import { expect, test } from "bun:test";
import {
  activeAgentTaskCount,
  agentTaskFilterCounts,
  agentTaskMatchesFilters,
  clickUpDoneBlock,
  clickUpStartBlock,
  isAgentTaskSnapshot,
  type AgentTask,
  type AgentTaskFilter,
  type AgentTaskStatus,
} from "./agentTasks";
import type { ClickUpStatusType } from "./clickup";

function task(status: AgentTaskStatus, extra: Partial<AgentTask> = {}) {
  return {
    id: `${status}-${Math.random()}`,
    title: "t",
    description: "d",
    prompt: "p",
    clickup: null,
    review: null,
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

const tasks = [
  task("running"),
  task("queued"),
  task("queued"),
  task("needs_review"),
  task("done"),
];

test("filters combine, and none selected shows everything", () => {
  expect(agentTaskFilterCounts(tasks)).toEqual({
    queued: 2,
    running: 2,
    done: 1,
  });
  const shown = (filters: AgentTaskFilter[]) =>
    tasks.filter((entry) => agentTaskMatchesFilters(entry, filters)).length;
  expect(shown([])).toBe(5);
  expect(shown(["queued"])).toBe(2);
  expect(shown(["running"])).toBe(2);
  expect(shown(["queued", "done"])).toBe(3);
});

test("badge counts queued, running and needs review", () => {
  expect(activeAgentTaskCount(tasks)).toBe(4);
  expect(activeAgentTaskCount([task("done")])).toBe(0);
});

test("ClickUp's status name gates starting and finishing", () => {
  const at = (status: string, status_type: ClickUpStatusType = "custom") => ({
    status,
    status_type,
  });
  expect(clickUpStartBlock(null)).toContain("Create a ClickUp task");
  expect(clickUpStartBlock(at("Open"))).toBeNull();
  // ClickUp's "open" type is the first column, here the backlog.
  expect(clickUpStartBlock(at("backlog", "open"))).toContain("backlog");
  expect(clickUpStartBlock(at("in progress"))).toContain("must be Open");

  expect(clickUpDoneBlock(null)).toBeString();
  expect(clickUpDoneBlock(at("Open"))).toContain("In review");
  expect(clickUpDoneBlock(at("in progress"))).toBeString();
  expect(clickUpDoneBlock(at("IN REVIEW"))).toBeNull();
  expect(clickUpDoneBlock(at("ready for qa"))).toBeNull();
  expect(clickUpDoneBlock(at("Closed", "closed"))).toBeNull();
});

test("isAgentTaskSnapshot rejects malformed pushes", () => {
  expect(isAgentTaskSnapshot({ revision: 1, tasks: [task("queued")] })).toBe(
    true,
  );
  expect(isAgentTaskSnapshot({ revision: 1, tasks: [{ id: "x" }] })).toBe(
    false,
  );
  expect(isAgentTaskSnapshot({ tasks: [] })).toBe(false);
});
