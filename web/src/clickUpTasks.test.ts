import { describe, expect, test } from "bun:test";
import type { ClickUpTask } from "../../shared/clickup";
import { renderJiraTemplate } from "../../shared/jira";
import {
  clickUpStatuses,
  clickUpTemplateIssue,
  defaultClickUpPrompt,
  filterClickUpTasks,
} from "./clickUpTasks";

function task(patch: Partial<ClickUpTask>): ClickUpTask {
  return {
    id: "1",
    custom_id: null,
    name: "Task",
    description: "",
    status: "to do",
    status_type: "open",
    status_color: null,
    priority: null,
    assignees: [],
    tags: [],
    points: null,
    updated_at: "2026-01-01T00:00:00.000Z",
    due_at: null,
    url: "https://app.clickup.com/t/1",
    parent: null,
    ...patch,
  };
}

const tasks = [
  task({
    id: "a",
    name: "Fix login",
    priority: "low",
    updated_at: "2026-01-03T00:00:00.000Z",
  }),
  task({
    id: "b",
    custom_id: "DEV-7",
    name: "Add billing",
    status: "in progress",
    status_type: "custom",
    priority: "urgent",
    assignees: [{ id: "7", name: "Ada", initials: "A" }],
    tags: ["payments"],
    updated_at: "2026-01-02T00:00:00.000Z",
  }),
  task({
    id: "c",
    name: "Ship it",
    status: "complete",
    status_type: "closed",
    updated_at: "2026-01-04T00:00:00.000Z",
  }),
];

describe("filterClickUpTasks", () => {
  test("sorts by most recently updated by default", () => {
    expect(filterClickUpTasks(tasks, {}, null).map((t) => t.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  test("matches text against name, IDs and tags", () => {
    const ids = (text: string) =>
      filterClickUpTasks(tasks, { text }, null).map((t) => t.id);
    expect(ids("login")).toEqual(["a"]);
    expect(ids("dev-7")).toEqual(["b"]);
    expect(ids("#b")).toEqual(["b"]);
    expect(ids("PAYMENTS")).toEqual(["b"]);
  });

  test("filters by status and assignee", () => {
    expect(
      filterClickUpTasks(tasks, { statuses: ["In Progress"] }, null).map(
        (t) => t.id,
      ),
    ).toEqual(["b"]);
    expect(
      filterClickUpTasks(tasks, { assignee: "me" }, "7").map((t) => t.id),
    ).toEqual(["b"]);
    expect(filterClickUpTasks(tasks, { assignee: "me" }, null)).toEqual([]);
    expect(
      filterClickUpTasks(tasks, { assignee: "unassigned" }, "7").map(
        (t) => t.id,
      ),
    ).toEqual(["c", "a"]);
  });

  test("sorts by priority or status", () => {
    expect(
      filterClickUpTasks(tasks, { sort: "priority" }, null).map((t) => t.id),
    ).toEqual(["b", "a", "c"]);
    expect(
      filterClickUpTasks(tasks, { sort: "status" }, null).map((t) => t.id),
    ).toEqual(["a", "b", "c"]);
  });
});

test("clickUpStatuses keeps first-seen order", () => {
  expect(clickUpStatuses([...tasks, tasks[0]])).toEqual([
    "to do",
    "in progress",
    "complete",
  ]);
});

test("presets render with ClickUp task values", () => {
  const issue = clickUpTemplateIssue(tasks[1]);
  expect(
    renderJiraTemplate(
      "{{issue.key}} {{issue.summary}} {{issue.assignee}} {{issue.url}}",
      issue,
    ),
  ).toBe("DEV-7 Add billing Ada https://app.clickup.com/t/1");
  expect(issue.status_category).toBe("indeterminate");
  expect(defaultClickUpPrompt(tasks[0])).toBe(
    "Work on ClickUp task #a: Fix login.\n\nTask: https://app.clickup.com/t/1",
  );
});
