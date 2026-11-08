import { expect, test } from "bun:test";
import { canCreateTask } from "./NewTaskDialog";

test("Create task needs a title, a prompt, and for Start now a workspace and agent (AC60)", () => {
  const form = { title: "T", prompt: "P", start: "queue" as const, workspaceId: "", agent: "" };
  expect(canCreateTask(form)).toBe(true);
  expect(canCreateTask({ ...form, title: " " })).toBe(false);
  expect(canCreateTask({ ...form, prompt: "" })).toBe(false);
  expect(canCreateTask({ ...form, start: "now" })).toBe(false);
  expect(canCreateTask({ ...form, start: "now", workspaceId: "w1", agent: "claude" })).toBe(true);
});
