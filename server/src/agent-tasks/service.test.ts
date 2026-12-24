import { describe, expect, test } from "bun:test";
import type {
  AgentTask,
  AgentTaskReview,
  AgentTaskSnapshot,
} from "../../../shared/agentTasks";
import type { ClickUpTask } from "../../../shared/clickup";
import { AGENT_RUN_PATH, handleAgentRunRequest } from "./runs";
import { createAgentTaskService } from "./service";
import { createMemoryAgentTaskStorage } from "./storage";

const TOKEN = "t".repeat(43);
const session = { tab_id: "tab-1", pane_id: "pane-1", terminal_id: "term-1" };

function setup(options: { warning?: string } = {}) {
  const pushes: AgentTaskSnapshot[] = [];
  const storage = createMemoryAgentTaskStorage();
  const remote = new Map<string, ClickUpTask>();
  const calls: unknown[] = [];
  const put = (id: string, status: string, patch: Partial<ClickUpTask> = {}) =>
    remote.set(id, {
      id,
      custom_id: null,
      name: `ClickUp ${id}`,
      description: "From ClickUp",
      status,
      status_type: "custom",
      status_color: "#123456",
      priority: null,
      assignees: [],
      tags: [],
      points: null,
      updated_at: "",
      due_at: null,
      url: `https://app.clickup.com/t/${id}`,
      parent: null,
      ...patch,
    });
  let sequence = 0;
  let clock = Date.parse("2026-11-04T00:00:00.000Z");
  const service = createAgentTaskService({
    storage,
    clickup: {
      async task(id) {
        calls.push(["task", id]);
        const task = remote.get(String(id));
        if (!task) throw new Error("That ClickUp task no longer exists.");
        return task;
      },
      async createTask(input) {
        calls.push(["create", input]);
        put("new", "backlog", {
          name: input.name,
          description: input.description,
        });
        return { task: remote.get("new")!, warning: options.warning ?? null };
      },
    },
    runUrl: (connectionId, token) =>
      connectionId === "local" ? `http://bridge/${token}` : null,
    newToken: () => TOKEN,
    publish: (snapshot) => pushes.push(snapshot),
    now: () => (clock += 1000),
    id: () => `task-${++sequence}`,
    publishDelayMs: 0,
  });
  const call = <T = AgentTask>(method: string, params: object = {}) =>
    service.handle(
      `bridge.tasks.${method}`,
      params as Record<string, unknown>,
    ) as Promise<T>;
  return { service, storage, pushes, call, put, calls };
}

type Setup = ReturnType<typeof setup>;
const plain = { title: "Fix redirect", description: "After pressing Back" };

async function started(context: Setup, connection_id = "local") {
  context.put("86a", "Open");
  const task = await context.call("create", { clickup_task_id: "86a" });
  const { run_url } = await context.call<{ run_url: string | null }>(
    "link_session",
    { id: task.id, connection_id, workspace_id: "w1", agent: "claude", session },
  );
  return { id: task.id, run_url };
}

describe("create", () => {
  test("a plain task is always queued, stored and published", async () => {
    const { call, storage, pushes, calls } = setup();
    const task = await call("create", { ...plain, status: "draft" });
    expect(task).toMatchObject({ ...plain, status: "queued", clickup: null });
    expect(storage.list()).toHaveLength(1);
    expect(pushes.map((push) => push.revision)).toEqual([1]);
    expect(calls).toEqual([]);
    await expect(call("create", { title: " " })).rejects.toThrow("Title");
  });

  test("Create ClickUp Task links the new ClickUp task", async () => {
    const { call, calls } = setup({ warning: "not in sprint" });
    const task = await call("create", {
      ...plain,
      create_clickup: true,
      sprint_id: "901",
    });
    expect(calls).toEqual([
      [
        "create",
        {
          name: plain.title,
          description: plain.description,
          sprintId: "901",
        },
      ],
    ]);
    expect(task).toMatchObject({
      ...plain,
      last_error: "not in sprint",
      clickup: { id: "new", status: "backlog" },
    });
  });

  test("invalid input never reaches ClickUp", async () => {
    const { call, calls } = setup();
    await expect(
      call("create", { ...plain, create_clickup: true, agent: 5 }),
    ).rejects.toThrow("Invalid agent");
    expect(calls).toEqual([]);
  });

  test("from ClickUp, the title and description come from ClickUp", async () => {
    const { call, put } = setup();
    put("86a", "Open");
    const create = () =>
      call("create", {
        clickup_task_id: "86a",
        title: "spoofed",
        prompt: "api only",
      });
    expect(await create()).toMatchObject({
      title: "ClickUp 86a",
      description: "From ClickUp",
      prompt: "api only",
      clickup: { id: "86a", status: "Open" },
    });
    await expect(create()).rejects.toThrow("already in the task list");
  });
});

describe("edit", () => {
  test("an unlinked task can be edited, and linked while editing", async () => {
    const { call } = setup();
    const { id } = await call("create", plain);
    expect(await call("update", { id, patch: { title: "New" } })).toMatchObject(
      { title: "New", clickup: null },
    );
    expect(
      await call("update", {
        id,
        patch: { title: "Newer" },
        create_clickup: true,
      }),
    ).toMatchObject({ title: "Newer", clickup: { id: "new" } });
  });

  test("a linked task only takes workspace, agent and prompt", async () => {
    const { call, put } = setup();
    put("86a", "Open");
    const { id } = await call("create", { clickup_task_id: "86a" });
    for (const patch of [{ title: "x" }, { description: "x" }])
      await expect(call("update", { id, patch })).rejects.toThrow(
        "come from the ClickUp task",
      );
    const patch = { workspace_id: "w2", agent: "claude", prompt: "p" };
    expect(await call("update", { id, patch })).toMatchObject(patch);
  });

  test("a started task cannot be edited", async () => {
    const context = setup();
    const { id } = await started(context);
    await expect(
      context.call("update", { id, patch: { prompt: "x" } }),
    ).rejects.toThrow("no longer be edited");
  });
});

describe("ClickUp gates", () => {
  test("a start needs an Open ClickUp task, read again first", async () => {
    const { call, put } = setup();
    const unlinked = await call("create", plain);
    await expect(call("check_start", { id: unlinked.id })).rejects.toThrow(
      "Create a ClickUp task",
    );
    put("86a", "Open");
    const { id } = await call("create", { clickup_task_id: "86a" });
    await call("check_start", { id });
    put("86a", "backlog");
    await expect(call("check_start", { id })).rejects.toThrow("must be Open");
    await expect(call("link_session", { id, session })).rejects.toThrow(
      "must be Open",
    );
  });

  test("done needs a ClickUp task in review", async () => {
    const context = setup();
    const { id } = await started(context);
    const done = () => context.call("set_status", { id, status: "done" });
    await expect(done()).rejects.toThrow("must be In review");
    context.put("86a", "in review");
    expect(await done()).toMatchObject({
      status: "done",
      clickup: { status: "in review" },
    });
    expect(
      await context.call("set_status", { id, status: "queued" }),
    ).toMatchObject({ status: "queued", session: null, started_at: null });
  });

  test("refresh mirrors ClickUp and is shared between browsers", async () => {
    const { call, put, calls, pushes } = setup();
    put("86a", "backlog");
    await call("create", { clickup_task_id: "86a" });
    calls.length = 0;
    put("86a", "Open", { name: "Renamed" });
    await Promise.all([call("refresh"), call("refresh")]);
    await call("refresh");
    expect(calls).toEqual([["task", "86a"]]);
    expect(pushes.at(-1)!.tasks[0]).toMatchObject({
      title: "Renamed",
      clickup: { status: "Open" },
    });
  });
});

describe("lifecycle", () => {
  test("a session is linked once", async () => {
    const context = setup();
    const { id, run_url } = await started(context);
    expect(run_url).toBe(`http://bridge/${TOKEN}`);
    expect(context.service.snapshot().tasks[0]).toMatchObject({
      status: "running",
      session,
    });
    await expect(
      context.call("link_session", { id, session }),
    ).rejects.toThrow("already been started");
    expect((await started(setup(), "remote")).run_url).toBeNull();
  });

  test("a failed start returns to the queue unless the run reported in", async () => {
    const failed = setup();
    const first = await started(failed);
    expect(
      await failed.call("start_failed", { id: first.id, error: "no agent" }),
    ).toMatchObject({ status: "queued", session: null, last_error: "no agent" });
    expect(failed.service.runAnswers(TOKEN)).toBeNull();

    const late = setup();
    const { id } = await started(late);
    late.service.reportRun(TOKEN, {
      event: "prompt",
      next: null,
      why: null,
      files: [],
      questions: [],
      settled: [],
    });
    await expect(
      late.call("start_failed", { id, error: "timeout" }),
    ).rejects.toThrow("already been started");
  });

  test("a notification for the linked pane moves it to needs review", async () => {
    const context = setup();
    await started(context);
    const { service } = context;
    const status = () => service.snapshot().tasks[0].status;
    service.onTaskEvent({ connectionId: "other", paneId: "pane-1", kind: "completed" });
    service.onTaskEvent({ connectionId: "local", paneId: "pane-2", kind: "completed" });
    expect(status()).toBe("running");
    service.onTaskEvent({ connectionId: "local", paneId: "pane-1", kind: "blocked" });
    expect(status()).toBe("needs_review");
  });

  test("delete removes the task", async () => {
    const { call, storage } = setup();
    const { id } = await call("create", plain);
    await call("delete", { id });
    expect(storage.list()).toHaveLength(0);
    await expect(call("delete", { id })).rejects.toThrow("no longer exists");
  });

  test("tasks are reloaded from storage on start", async () => {
    const first = setup();
    await first.call("create", plain);
    const service = createAgentTaskService({
      storage: first.storage,
      clickup: {} as never,
      publish: () => undefined,
      publishDelayMs: 0,
    });
    expect(service.snapshot().tasks).toHaveLength(1);
  });
});

describe("review", () => {
  const question = {
    id: "task.md:Q1:abc",
    file: "task.md",
    question: "Q1 Who may edit?",
    proposed: "admins",
    optional: false,
  };
  const stop = {
    event: "stop",
    next: "human",
    why: "answer Q1",
    files: [{ path: "task.md", content: "# T" }],
    questions: [question],
  };
  function endpoint(service: Setup["service"]) {
    const send = (init?: RequestInit, token = TOKEN) =>
      handleAgentRunRequest(
        new Request(`http://bridge${AGENT_RUN_PATH}${token}`, init),
        `${AGENT_RUN_PATH}${token}`,
        service,
      );
    return {
      send,
      post: (body: unknown) =>
        send({ method: "POST", body: JSON.stringify(body) }),
      get: async () => (await send()).json() as Promise<any>,
    };
  }

  test("a stop offers questions; the next prompt collects the answers", async () => {
    const context = setup();
    const { id } = await started(context);
    const { get, post } = endpoint(context.service);
    const task = () => context.service.snapshot().tasks[0];

    expect((await post(stop)).status).toBe(200);
    expect(task().review).toEqual({
      questions: 1,
      answered: 0,
      approval: false,
    });
    const review = await context.call<AgentTaskReview>("review_get", { id });
    expect(review).toMatchObject({ why: "answer Q1", files: stop.files });

    await expect(
      context.call("review_submit", { id, answers: { other: "x" } }),
    ).rejects.toThrow("at least one");
    await context.call("review_submit", {
      id,
      answers: { [question.id]: " editors " },
    });
    expect(task().review).toMatchObject({ questions: 1, answered: 1 });
    expect(await get()).toEqual({
      task_id: "CU-86a",
      answers: [{ id: question.id, file: "task.md", answer: "editors" }],
      approval: null,
    });

    context.service.onTaskEvent({ connectionId: "local", paneId: "pane-1", kind: "completed" });
    expect(task().status).toBe("needs_review");
    await post({ event: "prompt", questions: [], settled: [question.id] });
    expect(task()).toMatchObject({ status: "running", review: null });
    expect((await get()).answers).toEqual([]);
  });

  test("criteria are approved as shown, or sent back with changes", async () => {
    const context = setup();
    const { id } = await started(context);
    const { get, post } = endpoint(context.service);
    const ac = { ...question, id: "task.md:AC1:abc", optional: true };
    const approval = { id: "task.md:approve:v1", file: "task.md" };
    const ready = { ...stop, next: "approve", questions: [ac], approval };
    const submit = (params: object) =>
      context.call("review_submit", { id, ...params });
    const review = () => context.call<AgentTaskReview>("review_get", { id });

    // Nothing to approve while questions are open.
    await post(stop);
    await expect(submit({ approve: approval.id })).rejects.toThrow("changed");
    await post(ready);
    expect(context.service.snapshot().tasks[0].review).toEqual({
      questions: 1,
      answered: 0,
      approval: true,
    });

    // Only the version on offer, and never together with changes.
    for (const approve of ["task.md:approve:v0", null, true])
      await expect(submit({ approve })).rejects.toThrow("changed");
    await expect(
      submit({ approve: approval.id, answers: { [ac.id]: "no" } }),
    ).rejects.toThrow("Send your changes first");
    // An approval is not an answer, so it cannot be slipped in as one.
    await expect(
      submit({ answers: { [approval.id]: "approved" } }),
    ).rejects.toThrow("at least one");
    expect((await get()).approval).toBeNull();

    await submit({ approve: approval.id, answers: {} });
    expect(await get()).toEqual({
      task_id: "CU-86a",
      answers: [],
      approval,
    });
    expect(await review()).toMatchObject({
      answers: {},
      approval: { id: approval.id, approved: true },
    });

    // Changes sent before the agent picked it up withdraw the approval.
    await submit({ answers: { [ac.id]: "only editors" } });
    expect(await get()).toMatchObject({
      answers: [{ id: ac.id, answer: "only editors" }],
      approval: null,
    });

    // A new version drops the approval of the old one.
    await submit({ approve: approval.id });
    await post({ ...ready, approval: { ...approval, id: "task.md:approve:v2" } });
    expect((await get()).approval).toBeNull();
    expect((await review()).approval?.approved).toBe(false);

    await submit({ approve: "task.md:approve:v2" });
    await post({ event: "prompt", settled: ["task.md:approve:v2"] });
    expect((await get()).approval).toBeNull();
    expect(context.service.snapshot().tasks[0].review).toBeNull();
    expect((await post({ ...ready, approval: { id: "x" } })).status).toBe(400);
  });

  test("waiting for workers is not a review", async () => {
    const context = setup();
    await started(context);
    await endpoint(context.service).post({ event: "stop", next: "wait" });
    const event = { connectionId: "local", paneId: "pane-1" };
    context.service.onTaskEvent({ ...event, kind: "completed" });
    expect(context.service.snapshot().tasks[0].status).toBe("running");
    context.service.onTaskEvent({ ...event, kind: "blocked" });
    expect(context.service.snapshot().tasks[0].status).toBe("needs_review");
  });

  test("the endpoint needs the task's token and a valid report", async () => {
    const context = setup();
    const { id } = await started(context);
    const { send, post } = endpoint(context.service);
    expect((await send(undefined, "x".repeat(43))).status).toBe(404);
    expect((await send(undefined, "short")).status).toBe(404);
    expect((await send({ method: "DELETE" })).status).toBe(405);
    for (const body of [
      { ...stop, event: "other" },
      { ...stop, files: [{ path: "../run.json", content: "" }] },
      { ...stop, files: [{ path: "/etc/passwd", content: "" }] },
      { ...stop, questions: [{ id: "q" }] },
    ])
      expect((await post(body)).status).toBe(400);
    expect(context.service.snapshot().tasks[0].review).toBeNull();
    await context.call("delete", { id });
    expect((await send()).status).toBe(404);
  });
});
