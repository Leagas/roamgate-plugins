import { expect, test } from "bun:test";
import type { AgentTask } from "../../../shared/agentTasks";
import { taskMetaLine } from "./TasksPanel";

const base = {
  agent: null,
  started_at: null,
} as unknown as AgentTask;

test("task rows show status or agent, and elapsed time (AC46)", () => {
  const now = Date.parse("2026-11-04T12:06:00.000Z");
  expect(
    taskMetaLine(
      {
        ...base,
        status: "running",
        agent: "claude",
        started_at: "2026-11-04T12:00:00.000Z",
      },
      now,
    ),
  ).toBe("claude · 6m");
  expect(taskMetaLine({ ...base, status: "queued", agent: "claude" })).toBe(
    "Queued · claude",
  );
  expect(taskMetaLine({ ...base, status: "needs_review" })).toBe("Needs review");
  expect(taskMetaLine({ ...base, status: "queued" })).toBe(
    "Queued · Unassigned",
  );
});
