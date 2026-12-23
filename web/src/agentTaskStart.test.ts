import { afterEach, expect, spyOn, test } from "bun:test";
import {
  agentReady,
  claudeStartupCommand,
  continueAgentTask,
  herdrCommand,
  startAgentTask,
} from "./agentTaskStart";
import { roamgateLocalStorage } from "./browserStorage";

const spies: Array<{ mockRestore: () => void }> = [];
afterEach(() => spies.splice(0).forEach((spy) => spy.mockRestore()));

function storage(values: Record<string, string> = {}) {
  spies.push(
    spyOn(roamgateLocalStorage, "getItem").mockImplementation(
      (key) => values[key] ?? null,
    ),
  );
}

const created = {
  type: "tab_created",
  tab: { tab_id: "tab-9" },
  root_pane: { pane_id: "pane-9", terminal_id: "term-9", tab_id: "tab-9" },
};

function fakeClient(agentReplies: unknown[]) {
  const calls: { method: string; params: any }[] = [];
  return {
    calls,
    client: {
      connectionId: "local",
      isCurrent: () => true,
      async call(method: string, params: any = {}) {
        calls.push({ method, params });
        if (method === "agent.get") {
          const next = agentReplies.length > 1 ? agentReplies.shift() : agentReplies[0];
          if (next instanceof Error) throw next;
          return { agent: next };
        }
        return {};
      },
    },
  };
}

const RUN_URL = "http://127.0.0.1:8788/api/agent-runs/tok";
const claude = {
  workspaceId: "w1",
  agent: "claude",
  agentCommand: "claude",
  command: "/herdr CU-1",
};
const typed = (calls: { method: string; params: any }[]) =>
  calls
    .filter((call) => call.method === "pane.send_input")
    .map((call) => call.params.text);

test("the slash command is one shell-safe argument", () => {
  expect(herdrCommand("86abc", "")).toBe("/herdr CU-86abc");
  expect(herdrCommand("86abc", " only the api\n\x1b[31m part ")).toBe(
    "/herdr CU-86abc only the api [31m part",
  );
  expect(claudeStartupCommand("claude", "/herdr CU-1 don't $(x)", null)).toBe(
    "claude '/herdr CU-1 don'\\''t $(x)'",
  );
  expect(
    claudeStartupCommand("claude --model opus", "/herdr CU-1", RUN_URL),
  ).toBe(
    `ROAMGATE_RUN_URL='${RUN_URL}' claude --model opus --settings .claude/roamgate.settings.json '/herdr CU-1'`,
  );
});

test("Claude gets the command on startup, after the session is linked", async () => {
  storage();
  const { client, calls } = fakeClient([
    new Error("agent_not_found: pane-9"),
    { agent: "claude", agent_status: "working" },
  ]);
  const order: string[] = [];
  const session = await startAgentTask(
    {
      client,
      createTab: async (workspaceId) => {
        order.push(`tab:${workspaceId}`);
        return created;
      },
      link: async (linked) => {
        order.push(`link:${linked.pane_id}:${typed(calls).length}`);
        return RUN_URL;
      },
      wait: async () => undefined,
    },
    claude,
  );
  expect(session).toEqual({ tab_id: "tab-9", pane_id: "pane-9", terminal_id: "term-9" });
  expect(order).toEqual(["tab:w1", "link:pane-9:0"]);
  expect(typed(calls)).toEqual([
    claudeStartupCommand("claude", "/herdr CU-1", RUN_URL),
  ]);
});

test("uses the user's saved launch command for the agent", async () => {
  storage({
    [`agentLaunchCommand.v1:${JSON.stringify(["local", "claude"])}`]:
      "claude --model opus",
  });
  const { client, calls } = fakeClient([{ agent: "claude" }]);
  await startAgentTask(
    { client, createTab: async () => created, link: async () => null },
    claude,
  );
  expect(typed(calls)).toEqual(["claude --model opus '/herdr CU-1'"]);
});

test("other agents have the command typed once they are ready", async () => {
  storage();
  const { client, calls } = fakeClient([
    { agent: "codex", agent_status: "working" },
    { agent: "codex", agent_status: "idle" },
  ]);
  await startAgentTask(
    {
      client,
      createTab: async () => created,
      link: async () => RUN_URL,
      wait: async () => undefined,
    },
    { ...claude, agent: "codex", agentCommand: "codex" },
  );
  expect(typed(calls)).toEqual(["codex --no-daemon", "/herdr CU-1"]);
});

test("times out when the agent never appears", async () => {
  storage();
  let clock = 0;
  const { client, calls } = fakeClient([new Error("agent_not_found: pane-9")]);
  await expect(
    startAgentTask(
      {
        client,
        createTab: async () => created,
        link: async () => null,
        wait: async (ms) => {
          clock += ms;
        },
        now: () => clock,
      },
      claude,
    ),
  ).rejects.toThrow("did not start within 60 seconds");
  expect(typed(calls)).toHaveLength(1);
});

test("a failed tab or link never starts an agent", async () => {
  storage();
  const { client, calls } = fakeClient([]);
  await expect(
    startAgentTask(
      { client, createTab: async () => undefined, link: async () => null },
      claude,
    ),
  ).rejects.toThrow("could not open a tab");
  await expect(
    startAgentTask(
      {
        client,
        createTab: async () => created,
        link: async () => {
          throw new Error("bridge unavailable");
        },
      },
      claude,
    ),
  ).rejects.toThrow("bridge unavailable");
  expect(typed(calls)).toEqual([]);
});

test("a review continues only a session that waits for input", async () => {
  const idle = fakeClient([{ agent: "claude", agent_status: "idle" }]);
  expect(
    await continueAgentTask(idle.client, "pane-9", "claude", "/herdr CU-1"),
  ).toBe(true);
  expect(typed(idle.calls)).toEqual(["/herdr CU-1"]);
  for (const reply of [
    { agent: "claude", agent_status: "working" },
    new Error("agent_not_found: pane-9"),
  ]) {
    const busy = fakeClient([reply]);
    expect(
      await continueAgentTask(busy.client, "pane-9", "claude", "/herdr CU-1"),
    ).toBe(false);
    expect(typed(busy.calls)).toEqual([]);
  }
});

test("agentReady matches Ranger's readiness check", () => {
  expect(agentReady({ agent: "claude", agent_status: "idle" }, "claude")).toBe(true);
  expect(agentReady({ agent: "claude", agent_status: "working" }, "claude")).toBe(false);
  expect(agentReady({ agent: "codex", agent_status: "unknown" }, "codex")).toBe(true);
  expect(agentReady({ agent: "codex", agent_status: "idle" }, "claude")).toBe(false);
  expect(agentReady(undefined, "claude")).toBe(false);
});
