import type { AgentTask, AgentTaskSession } from "../../shared/agentTasks";
import type { ConnectionClient } from "./api";
import { parseAgentIntegrations } from "./agentIntegrations";
import {
  continueAgentTask,
  herdrCommand,
  startAgentTask,
} from "./agentTaskStart";
import { callTasks } from "./issueTrackers";
import { store } from "./store";

const startingTasks = new Set<string>();

/**
 * Starts a queued task in the active connection. A failure leaves it queued
 * with the error on its row and in a toast.
 */
export async function runAgentTask(
  task: AgentTask,
  client: ConnectionClient,
): Promise<boolean> {
  if (startingTasks.has(task.id)) return false;
  startingTasks.add(task.id);
  const link = async (session: AgentTaskSession) => {
    const { run_url } = await callTasks<{ run_url: string | null }>(
      "link_session",
      {
        id: task.id,
        connection_id: client.connectionId,
        workspace_id: task.workspace_id,
        agent: task.agent,
        session,
      },
    );
    return run_url;
  };
  try {
    if (!task.workspace_id || !task.agent)
      throw new Error("Choose a workspace and an agent before starting.");
    if (task.connection_id && task.connection_id !== client.connectionId)
      throw new Error(
        "This task belongs to another server. Switch to it to start the task.",
      );
    // Reads ClickUp again, so a stale status never starts a task.
    await callTasks("check_start", { id: task.id });
    if (!task.clickup) throw new Error("This task has no ClickUp task.");
    const integrations = parseAgentIntegrations(
      await client.call("integration.list"),
    );
    const integration = integrations.find((item) => item.target === task.agent);
    await startAgentTask(
      {
        client,
        createTab: (workspaceId) => store.createTab(workspaceId),
        link,
      },
      {
        workspaceId: task.workspace_id,
        agent: task.agent,
        agentCommand: integration?.command ?? task.agent,
        command: herdrCommand(task.clickup.id, task.prompt),
      },
    );
    return true;
  } catch (error) {
    const message = (error as Error).message || "The agent did not start.";
    // The bridge keeps the task running if its agent has already reported in.
    await callTasks("start_failed", { id: task.id, error: message }).catch(
      () => undefined,
    );
    store.notify({
      kind: "error",
      message: "Task could not start",
      detail: message,
    });
    return false;
  } finally {
    startingTasks.delete(task.id);
  }
}

/**
 * Saves review answers or an approval, then has the waiting session run
 * `/herdr` again: its hook applies them before the skill reads the run files.
 */
export async function submitTaskReview(
  task: AgentTask,
  decision: { answers: Record<string, string> } | { approve: string },
  client: ConnectionClient,
) {
  await callTasks("review_submit", { id: task.id, ...decision });
  const { session, clickup, agent } = task;
  let continued = false;
  if (session && clickup && agent && task.connection_id === client.connectionId)
    // It is saved, so a failure here must not look like a lost save.
    continued = await continueAgentTask(
      client,
      session.pane_id,
      agent,
      herdrCommand(clickup.id, ""),
    ).catch(() => false);
  if (!continued)
    store.notify({
      kind: "info",
      message: "approve" in decision ? "Approval saved" : "Answers saved",
      detail:
        "The agent is not waiting for input here. It gets this at its next prompt.",
    });
}
