import type { AgentTaskSession } from "../../shared/agentTasks";
import type { ConnectionClient } from "./api";
import {
  defaultAgentLaunchCommand,
  readAgentLaunchCommand,
} from "./agentLauncher";
import { sendTerminalComposerText } from "./terminalComposer";

export const AGENT_START_TIMEOUT_MS = 60_000;
const POLL_MS = 1000;

/** Hooks in the orchestrator repo that report to Roamgate; see ARCHITECTURE. */
export const HERDR_SETTINGS_PATH = ".claude/roamgate.settings.json";

/** `/herdr <task ID> [prompt]`, on one line and without control characters. */
export function herdrCommand(clickUpId: string, prompt: string): string {
  const extra = prompt.replace(/[\s\x00-\x1f\x7f-\x9f]+/g, " ").trim();
  return `/herdr CU-${clickUpId}${extra ? ` ${extra}` : ""}`;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Claude Code runs a slash command given as its first argument on startup. */
export function claudeStartupCommand(
  launch: string,
  command: string,
  runUrl: string | null,
): string {
  return [
    ...(runUrl ? [`ROAMGATE_RUN_URL=${shellQuote(runUrl)}`] : []),
    launch,
    ...(runUrl ? [`--settings ${HERDR_SETTINGS_PATH}`] : []),
    shellQuote(command),
  ].join(" ");
}

export type StartAgentTaskDeps = {
  client: Pick<ConnectionClient, "call" | "connectionId" | "isCurrent">;
  /** Creates a tab in the workspace; resolves to Herdr's tab.create reply. */
  createTab(workspaceId: string): Promise<unknown>;
  /**
   * Records the session on the task and returns the URL the run reports to.
   * Runs before anything is typed, so a failed link never starts an agent.
   */
  link(session: AgentTaskSession): Promise<string | null>;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
};

export type StartAgentTaskInput = {
  workspaceId: string;
  agent: string;
  /** The integration's default command (integration.list). */
  agentCommand: string;
  /** The slash command to run, from `herdrCommand`. */
  command: string;
};

function sessionFromCreate(result: unknown): AgentTaskSession | null {
  const reply = (result ?? {}) as {
    root_pane?: { pane_id?: unknown; terminal_id?: unknown; tab_id?: unknown };
    tab?: { tab_id?: unknown };
  };
  const pane = reply.root_pane;
  const tabId = pane?.tab_id ?? reply.tab?.tab_id;
  if (
    typeof pane?.pane_id !== "string" ||
    typeof pane.terminal_id !== "string" ||
    typeof tabId !== "string"
  )
    return null;
  return { tab_id: tabId, pane_id: pane.pane_id, terminal_id: pane.terminal_id };
}

/** Herdr reports the agent ready the same way Ranger's start_agent checks. */
export function agentReady(live: unknown, agent: string): boolean {
  if (!live || typeof live !== "object") return false;
  const value = live as {
    agent?: unknown;
    agent_status?: unknown;
    interactive_ready?: unknown;
  };
  if (value.agent !== agent) return false;
  const status = String(value.agent_status);
  return (
    value.interactive_ready === true ||
    status === "idle" ||
    status === "done" ||
    (agent === "codex" && status === "unknown")
  );
}

/**
 * Opens a tab in the workspace, links it to the task, then runs the user's
 * launch command for the agent (the one the composer's agent launcher uses).
 * Claude gets the slash command as a startup argument, so nothing is typed
 * into it; other agents have it typed once Herdr reports them ready.
 */
export async function startAgentTask(
  deps: StartAgentTaskDeps,
  input: StartAgentTaskInput,
): Promise<AgentTaskSession> {
  const wait =
    deps.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = deps.now ?? Date.now;
  const session = sessionFromCreate(await deps.createTab(input.workspaceId));
  if (!session) throw new Error("Roamgate could not open a tab for the agent.");
  const runUrl = await deps.link(session);
  const launch = readAgentLaunchCommand(
    deps.client.connectionId,
    input.agent,
    defaultAgentLaunchCommand(input.agent, input.agentCommand),
  );
  const onStartup = input.agent === "claude";
  await sendTerminalComposerText(
    deps.client,
    session.pane_id,
    onStartup ? claudeStartupCommand(launch, input.command, runUrl) : launch,
    true,
  );
  const deadline = now() + AGENT_START_TIMEOUT_MS;
  while (true) {
    if (!deps.client.isCurrent())
      throw new Error("The connection changed before the agent started.");
    let live: { agent?: unknown; agent_status?: unknown } | undefined;
    try {
      live = (await deps.client.call("agent.get", { target: session.pane_id }))
        ?.agent;
    } catch (error) {
      // Detection lags the launch; only a missing agent is worth waiting on.
      if (!(error instanceof Error) || !/^agent_not_found/.test(error.message))
        throw error;
    }
    // With the command already passed, a working or blocked agent has started.
    if (onStartup ? live?.agent === input.agent : agentReady(live, input.agent))
      break;
    if (live?.agent_status === "blocked")
      throw new Error(
        "The agent needs input before it is ready. Open its tab to continue.",
      );
    if (now() >= deadline)
      throw new Error(
        `${input.agent} did not start within ${AGENT_START_TIMEOUT_MS / 1000} seconds. Its tab is still open.`,
      );
    await wait(POLL_MS);
  }
  if (!onStartup)
    await sendTerminalComposerText(
      deps.client,
      session.pane_id,
      input.command,
      true,
    );
  return session;
}

/**
 * Continues a stopped orchestrator session after its questions were answered.
 * False when its agent is not waiting for input: the answers stay saved.
 */
export async function continueAgentTask(
  client: Pick<ConnectionClient, "call">,
  paneId: string,
  agent: string,
  command: string,
): Promise<boolean> {
  try {
    const live = (await client.call("agent.get", { target: paneId }))?.agent;
    if (!agentReady(live, agent)) return false;
  } catch (error) {
    if (error instanceof Error && /^agent_not_found/.test(error.message))
      return false;
    throw error;
  }
  await sendTerminalComposerText(client, paneId, command, true);
  return true;
}
