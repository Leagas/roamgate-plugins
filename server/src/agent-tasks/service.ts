import { randomUUID } from "node:crypto";
import {
  clickUpDoneBlock,
  clickUpStartBlock,
  type AgentTask,
  type AgentTaskClickUp,
  type AgentTaskReview,
  type AgentTaskSession,
  type AgentTaskSnapshot,
} from "../../../shared/agentTasks";
import type { ClickUpTask } from "../../../shared/clickup";
import {
  hashRunToken,
  newRunToken,
  parseReviewAnswers,
  parseReviewApproval,
  type AgentRunRecord,
  type AgentRunReport,
} from "./runs";
import type { AgentTaskStorage } from "./storage";

const LIMITS = { title: 200, description: 20_000, prompt: 20_000, id: 256 };
/** Repeated refreshes within this window reuse the last read. */
const REFRESH_INTERVAL_MS = 20_000;
const REFRESH_LIMIT = 50;
const REFRESH_CONCURRENCY = 4;

export type AgentTaskEvent = {
  connectionId: string;
  paneId?: string;
  kind: "completed" | "blocked";
};

/** The part of the ClickUp service that tasks need. */
export type AgentTaskClickUpPort = {
  task(id: unknown): Promise<ClickUpTask>;
  createTask(input: {
    name: string;
    description: string;
    sprintId?: string | null;
  }): Promise<{ task: ClickUpTask; warning: string | null }>;
};

export type AgentTaskServiceOptions = {
  storage: AgentTaskStorage;
  clickup: AgentTaskClickUpPort;
  /**
   * The URL a started agent reports to, or null when an agent on that
   * connection cannot reach this bridge.
   */
  runUrl?(connectionId: string | null, token: string): string | null;
  newToken?: () => string;
  publish(snapshot: AgentTaskSnapshot): void;
  now?: () => number;
  id?: () => string;
  /** Coalescing delay for snapshot pushes; Ranger uses the same 80 ms. */
  publishDelayMs?: number;
};

function text(value: unknown, field: string, max: number, required = true) {
  const result = typeof value === "string" ? value.trim() : "";
  if (required && !result) throw new Error(`${field} is required.`);
  if (result.length > max)
    throw new Error(`${field} is limited to ${max} characters.`);
  return result;
}

function optionalId(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || value.length > LIMITS.id)
    throw new Error(`Invalid ${field}.`);
  return value;
}

function session(value: unknown): AgentTaskSession {
  const raw = (value ?? {}) as Record<string, unknown>;
  const ids = ["tab_id", "pane_id", "terminal_id"] as const;
  for (const key of ids)
    if (typeof raw[key] !== "string" || !raw[key] || (raw[key] as string).length > LIMITS.id)
      throw new Error("Invalid agent session.");
  return {
    tab_id: raw.tab_id as string,
    pane_id: raw.pane_id as string,
    terminal_id: raw.terminal_id as string,
  };
}

function clickUpLink(task: ClickUpTask): AgentTaskClickUp {
  return {
    id: task.id,
    custom_id: task.custom_id,
    url: task.url,
    status: task.status,
    status_type: task.status_type,
    status_color: task.status_color,
  };
}

export function createAgentTaskService(options: AgentTaskServiceOptions) {
  const now = options.now ?? Date.now;
  const newId = options.id ?? randomUUID;
  const tasks = new Map(options.storage.list().map((task) => [task.id, task]));
  const runs = new Map(options.storage.runs().map((run) => [run.task_id, run]));
  /** Unlinked tasks whose ClickUp task is being created right now. */
  const linking = new Set<string>();
  let refreshing: Promise<void> | null = null;
  let refreshedAt = Number.NEGATIVE_INFINITY;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  function snapshot(): AgentTaskSnapshot {
    return {
      revision,
      tasks: [...tasks.values()]
        .sort(
          (a, b) =>
            b.created_at.localeCompare(a.created_at) ||
            a.id.localeCompare(b.id),
        )
        .map(withReview),
    };
  }

  /** Reviewable only while the orchestrator is stopped for a human. */
  function reviewable(task: AgentTask): AgentRunRecord | null {
    const run = runs.get(task.id);
    return run?.event === "stop" &&
      (run.questions.length > 0 || run.approval) &&
      (task.status === "running" || task.status === "needs_review")
      ? run
      : null;
  }

  function withReview(task: AgentTask): AgentTask {
    const run = reviewable(task);
    return {
      ...task,
      review: run
        ? {
            questions: run.questions.length,
            answered: Object.keys(run.answers).length,
            approval: Boolean(run.approval),
          }
        : null,
    };
  }

  function publish() {
    revision++;
    if (disposed) return;
    const delay = options.publishDelayMs ?? 80;
    if (delay <= 0) {
      options.publish(snapshot());
      return;
    }
    timer ??= setTimeout(() => {
      timer = undefined;
      if (!disposed) options.publish(snapshot());
    }, delay);
  }

  /** Commits before publishing, as Ranger does. */
  function save(task: AgentTask): AgentTask {
    options.storage.put(task);
    tasks.set(task.id, task);
    publish();
    return withReview(task);
  }

  function saveRun(run: AgentRunRecord) {
    options.storage.putRun(run);
    runs.set(run.task_id, run);
    publish();
  }

  function dropRun(taskId: string) {
    if (!runs.delete(taskId)) return;
    options.storage.removeRun(taskId);
  }

  function get(id: unknown): AgentTask {
    const task = typeof id === "string" ? tasks.get(id) : undefined;
    if (!task) throw new Error("That task no longer exists.");
    return task;
  }

  const stamp = () => new Date(now()).toISOString();

  /** ClickUp owns a linked task's title, description and status. */
  function mirrored(task: ClickUpTask) {
    return {
      title: task.name.trim().slice(0, LIMITS.title),
      description: task.description,
      clickup: clickUpLink(task),
    };
  }

  function requireUnusedClickUpTask(clickUpId: string) {
    for (const task of tasks.values())
      if (task.clickup?.id === clickUpId && task.status !== "done")
        throw new Error(
          `This ClickUp task is already in the task list as "${task.title}".`,
        );
  }

  async function createClickUpTask(
    fields: { title: string; description: string },
    sprintId: unknown,
  ) {
    const { task, warning } = await options.clickup.createTask({
      name: fields.title,
      description: fields.description,
      sprintId: optionalId(sprintId, "sprint"),
    });
    return { clickup: clickUpLink(task), last_error: warning };
  }

  async function create(params: Record<string, unknown>): Promise<AgentTask> {
    // Validate everything before ClickUp is asked to create anything.
    const placement = {
      connection_id: optionalId(params.connection_id, "connection"),
      workspace_id: optionalId(params.workspace_id, "workspace"),
      agent: optionalId(params.agent, "agent"),
      prompt: text(params.prompt, "Prompt", LIMITS.prompt, false),
    };
    let content: Pick<AgentTask, "title" | "description" | "clickup"> & {
      last_error?: string | null;
    };
    if (params.clickup_task_id !== undefined) {
      const clickUpTask = await options.clickup.task(params.clickup_task_id);
      requireUnusedClickUpTask(clickUpTask.id);
      content = mirrored(clickUpTask);
    } else {
      const fields = {
        title: text(params.title, "Title", LIMITS.title),
        description: text(
          params.description,
          "Description",
          LIMITS.description,
          false,
        ),
      };
      content = {
        ...fields,
        ...(params.create_clickup === true
          ? await createClickUpTask(fields, params.sprint_id)
          : { clickup: null }),
      };
    }
    const at = stamp();
    return save({
      id: newId(),
      last_error: null,
      ...content,
      ...placement,
      review: null,
      status: "queued",
      session: null,
      started_at: null,
      created_at: at,
      updated_at: at,
    });
  }

  function editable(id: unknown): AgentTask {
    const task = get(id);
    if (task.status !== "queued")
      throw new Error("A started task can no longer be edited.");
    if (linking.has(task.id))
      throw new Error("The ClickUp task is still being created.");
    return task;
  }

  async function update(params: Record<string, unknown>): Promise<AgentTask> {
    const task = editable(params.id);
    const patch = (params.patch ?? {}) as Record<string, unknown>;
    if (task.clickup && ("title" in patch || "description" in patch))
      throw new Error("The title and description come from the ClickUp task.");
    const next = { ...task };
    if ("title" in patch) next.title = text(patch.title, "Title", LIMITS.title);
    if ("description" in patch)
      next.description = text(
        patch.description,
        "Description",
        LIMITS.description,
        false,
      );
    if ("prompt" in patch)
      next.prompt = text(patch.prompt, "Prompt", LIMITS.prompt, false);
    if ("connection_id" in patch)
      next.connection_id = optionalId(patch.connection_id, "connection");
    if ("workspace_id" in patch)
      next.workspace_id = optionalId(patch.workspace_id, "workspace");
    if ("agent" in patch) next.agent = optionalId(patch.agent, "agent");
    if (params.create_clickup === true && !task.clickup) {
      linking.add(task.id);
      try {
        Object.assign(next, await createClickUpTask(next, params.sprint_id));
      } finally {
        linking.delete(task.id);
      }
      get(task.id);
    }
    next.updated_at = stamp();
    return save(next);
  }

  /** Reads one linked task again; a failure leaves the last known status. */
  async function refreshOne(id: string): Promise<AgentTask> {
    const before = get(id);
    if (!before.clickup) return before;
    const fresh = mirrored(await options.clickup.task(before.clickup.id));
    const task = get(id);
    if (
      task.title === fresh.title &&
      task.description === fresh.description &&
      JSON.stringify(task.clickup) === JSON.stringify(fresh.clickup)
    )
      return task;
    save({ ...task, ...fresh });
    return get(id);
  }

  async function refreshAll() {
    const queue = [...tasks.values()]
      .filter(
        (task) =>
          task.clickup &&
          (task.status !== "done" ||
            !["done", "closed"].includes(task.clickup.status_type)),
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, REFRESH_LIMIT)
      .map((task) => task.id);
    let failure: unknown;
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        if (disposed || !tasks.has(id)) continue;
        await refreshOne(id).catch((error) => {
          failure ??= error;
        });
      }
    };
    await Promise.all(Array.from({ length: REFRESH_CONCURRENCY }, worker));
    if (failure) throw failure;
  }

  /** Every browser polls; they share one read of ClickUp per interval. */
  async function refresh() {
    if (!refreshing) {
      if (now() - refreshedAt < REFRESH_INTERVAL_MS) return { ok: true };
      refreshedAt = now();
      refreshing = refreshAll().finally(() => {
        refreshing = null;
      });
    }
    await refreshing;
    return { ok: true };
  }

  function startable(task: AgentTask): AgentTask {
    if (task.status !== "queued")
      throw new Error("This task has already been started.");
    const blocked = clickUpStartBlock(task.clickup);
    if (blocked) throw new Error(blocked);
    return task;
  }

  /** Called before a tab is opened, so a closed gate leaves nothing behind. */
  async function checkStart(params: Record<string, unknown>) {
    startable(await refreshOne(get(params.id).id));
    return { ok: true };
  }

  function linkSession(params: Record<string, unknown>) {
    const task = startable(get(params.id));
    const connectionId = optionalId(params.connection_id, "connection");
    const linked = session(params.session);
    const token = (options.newToken ?? newRunToken)();
    const runUrl = options.runUrl?.(connectionId, token) ?? null;
    dropRun(task.id);
    if (runUrl)
      saveRun({
        task_id: task.id,
        token_hash: hashRunToken(token),
        event: null,
        next: null,
        why: null,
        files: [],
        questions: [],
        answers: {},
        updated_at: stamp(),
      });
    const saved = save({
      ...task,
      status: "running",
      connection_id: connectionId,
      workspace_id: optionalId(params.workspace_id, "workspace"),
      agent: optionalId(params.agent, "agent"),
      session: linked,
      started_at: stamp(),
      last_error: null,
      updated_at: stamp(),
    });
    return { task: saved, run_url: runUrl };
  }

  /**
   * The agent never appeared after its session was linked. Back to the queue,
   * unless the run reported in, which proves that it did start.
   */
  function startFailed(params: Record<string, unknown>): AgentTask {
    const task = get(params.id);
    const error = String(params.error ?? "").trim().slice(0, 2000) || null;
    if (task.status === "queued")
      return save({ ...task, last_error: error, updated_at: stamp() });
    if (task.status !== "running" || runs.get(task.id)?.event)
      throw new Error("This task has already been started.");
    dropRun(task.id);
    return save({
      ...task,
      status: "queued",
      session: null,
      started_at: null,
      last_error: error,
      updated_at: stamp(),
    });
  }

  async function setStatus(params: Record<string, unknown>) {
    let task = get(params.id);
    if (params.status === "done") {
      if (task.status === "done") return withReview(task);
      task = await refreshOne(task.id);
      const blocked = clickUpDoneBlock(task.clickup);
      if (blocked) throw new Error(blocked);
      return save({ ...task, status: "done", updated_at: stamp() });
    }
    if (params.status === "queued") {
      if (task.status === "queued") return withReview(task);
      if (task.status !== "done")
        throw new Error("A started task cannot go back to the queue.");
      if (task.clickup) requireUnusedClickUpTask(task.clickup.id);
      // Reopen: back in the queue, ready to start a fresh session.
      dropRun(task.id);
      return save({
        ...task,
        status: "queued",
        session: null,
        started_at: null,
        last_error: null,
        updated_at: stamp(),
      });
    }
    throw new Error("Unsupported task status.");
  }

  function reviewGet(params: Record<string, unknown>): AgentTaskReview {
    const run = reviewable(get(params.id));
    if (!run) throw new Error("This task has nothing to review.");
    const { approval, answers } = run;
    return {
      why: run.why,
      questions: run.questions,
      answers: Object.fromEntries(
        Object.entries(answers).filter(([id]) => id !== approval?.id),
      ),
      approval: approval
        ? { id: approval.id, approved: Object.hasOwn(answers, approval.id) }
        : null,
      files: run.files,
      updated_at: run.updated_at,
    };
  }

  function reviewSubmit(params: Record<string, unknown>): AgentTask {
    const task = get(params.id);
    const run = reviewable(task);
    if (!run) throw new Error("This task has nothing to review.");
    saveRun({
      ...run,
      // Answers replace an approval that was not picked up yet, and vice versa.
      answers:
        params.approve === undefined
          ? parseReviewAnswers(params.answers, run.questions)
          : parseReviewApproval(
              params.approve,
              params.answers,
              run.approval ?? null,
            ),
      updated_at: stamp(),
    });
    return withReview(task);
  }

  function runByToken(token: string): AgentRunRecord | null {
    const hash = hashRunToken(token);
    for (const run of runs.values()) if (run.token_hash === hash) return run;
    return null;
  }

  function remove(params: Record<string, unknown>) {
    const task = get(params.id);
    options.storage.remove(task.id);
    tasks.delete(task.id);
    runs.delete(task.id);
    publish();
    return { ok: true };
  }

  return {
    async handle(method: string, params: Record<string, unknown>) {
      switch (method) {
        case "bridge.tasks.list":
          return snapshot();
        case "bridge.tasks.create":
          return create(params);
        case "bridge.tasks.update":
          return update(params);
        case "bridge.tasks.link_session":
          return linkSession(params);
        case "bridge.tasks.set_status":
          return setStatus(params);
        case "bridge.tasks.refresh":
          return refresh();
        case "bridge.tasks.check_start":
          return checkStart(params);
        case "bridge.tasks.start_failed":
          return startFailed(params);
        case "bridge.tasks.review_get":
          return reviewGet(params);
        case "bridge.tasks.review_submit":
          return reviewSubmit(params);
        case "bridge.tasks.delete":
          return remove(params);
        default:
          throw new Error(`unknown task method: ${method}`);
      }
    },
    /** An agent finished a turn or needs input in a task's pane (AC49). */
    onTaskEvent(event: AgentTaskEvent) {
      if (!event.paneId) return;
      for (const task of tasks.values())
        if (
          task.status === "running" &&
          task.connection_id === event.connectionId &&
          task.session?.pane_id === event.paneId &&
          // The turn ended, but the orchestrator is waiting for its workers.
          !(
            event.kind === "completed" &&
            runs.get(task.id)?.event === "stop" &&
            runs.get(task.id)?.next === "wait"
          )
        )
          save({ ...task, status: "needs_review", updated_at: stamp() });
    },
    /** What the orchestrator fetches: the task's ID and unapplied decisions. */
    runAnswers(token: string) {
      const run = runByToken(token);
      const clickup = run && tasks.get(run.task_id)?.clickup;
      if (!run || !clickup) return null;
      return {
        task_id: `CU-${clickup.id}`,
        answers: run.questions
          .filter((question) => Object.hasOwn(run.answers, question.id))
          .map((question) => ({
            id: question.id,
            file: question.file,
            answer: run.answers[question.id],
          })),
        approval:
          run.approval && Object.hasOwn(run.answers, run.approval.id)
            ? run.approval
            : null,
      };
    },
    /** The orchestrator reports a prompt it received or a turn that ended. */
    reportRun(token: string, report: AgentRunReport) {
      const run = runByToken(token);
      const task = run && tasks.get(run.task_id);
      if (!run || !task) throw new Error("unknown run");
      const { settled, ...rest } = report;
      const open = new Set(report.questions.map((question) => question.id));
      if (report.approval) open.add(report.approval.id);
      saveRun({
        ...run,
        ...rest,
        answers: Object.fromEntries(
          Object.entries(run.answers).filter(
            ([id]) => open.has(id) && !settled.includes(id),
          ),
        ),
        updated_at: stamp(),
      });
      const working = report.event === "prompt" || report.next === "wait";
      if (working && task.status === "needs_review")
        save({ ...task, status: "running", updated_at: stamp() });
    },
    snapshot,
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      options.storage.close();
    },
  };
}
export type AgentTaskService = ReturnType<typeof createAgentTaskService>;
