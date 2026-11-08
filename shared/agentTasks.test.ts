import { expect, test } from "bun:test";
import {
  activeAgentTaskCount,
  agentTaskFilterCounts,
  agentTaskMatchesFilter,
  isAgentTaskSnapshot,
  type AgentTask,
  type AgentTaskStatus,
} from "./agentTasks";

function task(status: AgentTaskStatus, extra: Partial<AgentTask> = {}) {
  return {
    id: `${status}-${Math.random()}`,
    title: "t",
    prompt: "p",
    status,
    connection_id: null,
    workspace_id: null,
    agent: null,
    session: null,
    started_at: null,
    last_error: null,
    created_at: "2026-11-01T00:00:00.000Z",
    updated_at: "2026-11-01T00:00:00.000Z",
    ...extra,
  } satisfies AgentTask;
}

// The mockup: 1 running, 1 queued, 1 needs review, 2 drafts -> Open 5,
// Running 1, badge 3.
const mockup = [
  task("running"),
  task("queued"),
  task("needs_review"),
  task("draft"),
  task("draft"),
];

test("filters treat every unfinished status as open", () => {
  expect(agentTaskFilterCounts(mockup)).toEqual({
    open: 5,
    running: 1,
    done: 0,
  });
  expect(agentTaskMatchesFilter(task("done"), "open")).toBe(false);
  expect(agentTaskMatchesFilter(task("done"), "done")).toBe(true);
});

test("badge counts queued, running and needs review", () => {
  expect(activeAgentTaskCount(mockup)).toBe(3);
  expect(activeAgentTaskCount([task("draft"), task("done")])).toBe(0);
});

test("isAgentTaskSnapshot rejects malformed pushes", () => {
  expect(isAgentTaskSnapshot({ revision: 1, tasks: [task("draft")] })).toBe(
    true,
  );
  expect(isAgentTaskSnapshot({ revision: 1, tasks: [{ id: "x" }] })).toBe(
    false,
  );
  expect(isAgentTaskSnapshot({ tasks: [] })).toBe(false);
});
