import { expect, test } from "bun:test";
import { canSaveTask } from "./NewTaskDialog";

test("a task needs a title, and Start now a workspace, an agent and an Open ClickUp task", () => {
  const form = {
    title: "T",
    start: "queue" as const,
    workspaceId: "",
    agent: "",
    startBlock: "Not open",
  };
  expect(canSaveTask(form)).toBe(true);
  expect(canSaveTask({ ...form, title: " " })).toBe(false);
  const now = {
    ...form,
    start: "now" as const,
    workspaceId: "w1",
    agent: "claude",
  };
  expect(canSaveTask(now)).toBe(false);
  expect(canSaveTask({ ...now, startBlock: null })).toBe(true);
  expect(canSaveTask({ ...now, startBlock: null, agent: "" })).toBe(false);
});
