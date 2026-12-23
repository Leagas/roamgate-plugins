import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentTask } from "../../../shared/agentTasks";
import type { AgentRunRecord } from "./runs";
import { openAgentTaskStorage } from "./storage";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function tempPath() {
  const directory = mkdtempSync(join(tmpdir(), "roamgate-agent-tasks-"));
  directories.push(directory);
  return join(directory, "agent-tasks.sqlite");
}

const task: AgentTask = {
  id: "t1",
  title: "Fix LMS back-button redirect",
  description: "Fix the redirect after pressing Back",
  prompt: "Only the web app",
  clickup: {
    id: "86abc",
    custom_id: null,
    url: "https://app.clickup.com/t/86abc",
    status: "Open",
    status_type: "custom",
    status_color: "#4194f6",
  },
  review: null,
  status: "running",
  connection_id: "local",
  workspace_id: "w1",
  agent: "claude",
  session: { tab_id: "tab-1", pane_id: "pane-1", terminal_id: "term-1" },
  started_at: "2026-11-04T00:00:00.000Z",
  last_error: null,
  created_at: "2026-11-04T00:00:00.000Z",
  updated_at: "2026-11-04T00:00:00.000Z",
};

test("tasks survive closing and reopening the database (AC3, AC4)", () => {
  const path = tempPath();
  const storage = openAgentTaskStorage(path);
  storage.put(task);
  storage.put({ ...task, id: "t2", session: null, created_at: "2026-11-03T00:00:00.000Z" });
  storage.close();

  const reopened = openAgentTaskStorage(path);
  expect(reopened.list()).toEqual([
    task,
    {
      ...task,
      id: "t2",
      session: null,
      created_at: "2026-11-03T00:00:00.000Z",
    },
  ]);
  reopened.put({ ...task, status: "done" });
  reopened.remove("t2");
  expect(reopened.list().map((entry) => [entry.id, entry.status])).toEqual([
    ["t1", "done"],
  ]);
  reopened.close();
  if (process.platform !== "win32")
    expect(statSync(path).mode & 0o777).toBe(0o600);
});

test("a database from a newer Roamgate is refused", () => {
  const path = tempPath();
  openAgentTaskStorage(path).close();
  const db = new Database(path);
  db.exec("PRAGMA user_version = 99");
  db.close();
  expect(() => openAgentTaskStorage(path)).toThrow("Unsupported");
});

test("a database with the old Jira columns still opens and saves", () => {
  const path = tempPath();
  const db = new Database(path, { create: true });
  db.exec(`
    CREATE TABLE agent_tasks (
      id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL,
      preset_id TEXT, status TEXT NOT NULL, jira_key TEXT, jira_issue TEXT,
      connection_id TEXT, workspace_id TEXT, agent TEXT, session TEXT,
      started_at TEXT, sync_back INTEGER NOT NULL DEFAULT 0, sync_result TEXT,
      last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    INSERT INTO agent_tasks (id, title, prompt, preset_id, status, jira_key,
      sync_back, created_at, updated_at)
    VALUES ('old', 'Old', 'p', 'implement', 'draft', 'SDS-1', 1,
      '2026-11-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z');
    PRAGMA user_version = 1;
  `);
  db.close();

  const storage = openAgentTaskStorage(path);
  expect(storage.list().map((entry) => entry.id)).toEqual(["old"]);
  // The old prompt was the task's text, and drafts are now queued.
  expect(storage.list()[0]).toMatchObject({
    description: "p",
    prompt: "",
    status: "queued",
    clickup: null,
  });
  expect(storage.list()[0]).not.toHaveProperty("jira_key");
  storage.put(task);
  expect(storage.list().map((entry) => entry.id)).toEqual(["t1", "old"]);
  storage.close();
});

test("a run is stored beside its task and removed with it", () => {
  const path = tempPath();
  const storage = openAgentTaskStorage(path);
  const run: AgentRunRecord = {
    task_id: "t1",
    token_hash: "h",
    event: "stop",
    next: "human",
    why: null,
    files: [{ path: "task.md", content: "# T" }],
    questions: [],
    answers: {},
    updated_at: task.updated_at,
  };
  storage.put(task);
  storage.putRun(run);
  storage.close();
  const reopened = openAgentTaskStorage(path);
  expect(reopened.runs()).toEqual([run]);
  reopened.remove("t1");
  expect(reopened.runs()).toEqual([]);
  reopened.close();
});
