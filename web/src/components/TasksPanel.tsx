import { ArrowUpRight, CircleAlert, Ellipsis, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  AGENT_TASK_STATUS_LABELS,
  agentTaskFilterCounts,
  agentTaskMatchesFilters,
  clickUpDoneBlock,
  clickUpStartBlock,
  type AgentTask,
  type AgentTaskFilter,
} from "../../../shared/agentTasks";
import { clickUpTaskRef } from "../../../shared/clickup";
import { runAgentTask } from "../agentTaskActions";
import {
  callTasks,
  issuePanelsVisible,
  openNewTask,
  refreshLinkedTasks,
  selectTask,
  useIssueTrackers,
} from "../issueTrackers";
import { elapsedLabel } from "../issueTrackerFormat";
import { store } from "../store";
import { useConnectionClient } from "../useConnectionClient";
import { ClickUpStatusPill } from "./ClickUpStatusPill";
import { ConfirmDialog } from "./ModalDialogs";
import { NewTaskDialog, type NewTaskEdit } from "./NewTaskDialog";
import { TaskReviewDialog } from "./TaskReviewDialog";
import "./TasksPanel.css";

const CLICKUP_POLL_MS = 60_000;

const FILTERS: { value: AgentTaskFilter; label: string }[] = [
  { value: "queued", label: "Queued" },
  { value: "running", label: "Running" },
  { value: "done", label: "Done" },
];

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/** The secondary line: status or agent, then elapsed time. */
export function taskMetaLine(task: AgentTask, now = Date.now()): string {
  const parts: string[] = [];
  if (task.status === "running") {
    if (task.agent) parts.push(task.agent);
    const elapsed = elapsedLabel(task.started_at, now);
    if (elapsed) parts.push(elapsed);
  } else if (task.status === "queued") {
    parts.push(AGENT_TASK_STATUS_LABELS[task.status]);
    parts.push(task.agent ?? "Unassigned");
  } else {
    parts.push(AGENT_TASK_STATUS_LABELS[task.status]);
  }
  return parts.join(" · ");
}

/** Keeps ClickUp statuses current while the panel is on screen. */
function useClickUpPolling(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void refreshLinkedTasks();
    };
    refresh();
    const timer = window.setInterval(refresh, CLICKUP_POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active]);
}

/** Left sidebar Tasks panel. */
export function TasksPanel() {
  const {
    clickup,
    tasks,
    tasksError,
    tasksPanelOpen,
    selectedTaskId,
    supported,
  } = useIssueTrackers();
  const client = useConnectionClient();
  const [filters, setFilters] = useState<AgentTaskFilter[]>([]);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<AgentTask | null>(null);
  const [editing, setEditing] = useState<NewTaskEdit | null>(null);
  const [reviewing, setReviewing] = useState<AgentTask | null>(null);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const now = useNow(tasks.some((task) => task.status === "running"));

  const shown = supported && issuePanelsVisible(clickup) && tasksPanelOpen;
  useClickUpPolling(shown && tasks.some((task) => task.clickup));

  // Selecting a row never changes the filters: only visible rows are clickable.
  useEffect(() => {
    if (!selectedTaskId) return;
    listRef.current
      ?.querySelector<HTMLElement>(`[data-task-id="${CSS.escape(selectedTaskId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selectedTaskId]);

  useEffect(() => {
    if (!menuFor) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as Element | null)?.closest?.(".task-row-menu"))
        setMenuFor(null);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menuFor]);

  if (!shown) return null;

  const counts = agentTaskFilterCounts(tasks);
  const visible = tasks.filter((task) => agentTaskMatchesFilters(task, filters));

  const toggleFilter = (value: AgentTaskFilter) =>
    setFilters((current) =>
      current.includes(value)
        ? current.filter((entry) => entry !== value)
        : [...current, value],
    );

  const act = async (operation: () => Promise<unknown>) => {
    setMenuFor(null);
    setError(null);
    try {
      await operation();
    } catch (cause) {
      setError((cause as Error).message);
    }
  };

  const openSession = (task: AgentTask) => {
    if (!task.session) return;
    if (task.connection_id && task.connection_id !== client.connectionId) {
      setError("This task's session is on another server. Switch to it first.");
      return;
    }
    store.focusPane(task.session.pane_id);
  };

  return (
    <div className="panel tasks-panel" aria-label="Tasks">
      <div className="panel-head">
        <h2>Tasks</h2>
        <div className="panel-actions">
          <button
            type="button"
            className="panel-add"
            aria-label="New task"
            title="New task"
            onClick={() => openNewTask({})}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div className="tasks-filters" role="group" aria-label="Task status">
        {FILTERS.map((entry) => {
          const active = filters.includes(entry.value);
          return (
            <button
              key={entry.value}
              type="button"
              aria-pressed={active}
              className={active ? "is-active" : ""}
              onClick={() => toggleFilter(entry.value)}
            >
              {entry.label} <span>{counts[entry.value]}</span>
            </button>
          );
        })}
        {filters.length ? (
          <button
            type="button"
            className="tasks-filters-clear"
            onClick={() => setFilters([])}
          >
            <X size={11} aria-hidden="true" /> Clear filter
          </button>
        ) : null}
      </div>
      {tasksError || error ? (
        <p className="tasks-error" role="alert">
          {error ?? tasksError}
        </p>
      ) : null}
      <ul className="tasks-list" ref={listRef}>
        {visible.length === 0 ? (
          <li className="tasks-empty">
            {tasks.length ? "No tasks match." : "No tasks."}
          </li>
        ) : null}
        {visible.map((task) => (
          <li
            key={task.id}
            data-task-id={task.id}
            data-status={task.status}
            className={`task-row ${selectedTaskId === task.id ? "is-selected" : ""}`}
            onClick={() => selectTask(task.id)}
          >
            <span
              className="task-status-icon"
              data-status={task.status}
              title={AGENT_TASK_STATUS_LABELS[task.status]}
              aria-label={AGENT_TASK_STATUS_LABELS[task.status]}
              role="img"
            />
            <div className="task-copy">
              <strong>{task.title}</strong>
              <span>{taskMetaLine(task, now)}</span>
              {task.clickup ? (
                <span className="task-row-clickup">
                  <a
                    href={task.clickup.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${clickUpTaskRef(task.clickup)} in ClickUp`}
                    onClick={(event) => event.stopPropagation()}
                  >
                    {clickUpTaskRef(task.clickup)}
                    <ArrowUpRight size={11} aria-hidden="true" />
                  </a>
                  <ClickUpStatusPill task={task.clickup} />
                </span>
              ) : null}
              {task.review ? (
                <span className="task-row-review">
                  {task.review.answered
                    ? "Review saved, waiting for the agent"
                    : task.review.approval
                      ? "Waiting for your approval"
                      : `${task.review.questions} to review`}
                </span>
              ) : null}
              {task.last_error ? (
                <span className="task-row-error">
                  <CircleAlert size={11} aria-hidden="true" /> {task.last_error}
                </span>
              ) : null}
            </div>
            <div className="task-row-menu">
              <button
                type="button"
                className="panel-action"
                aria-label={`Actions for ${task.title}`}
                aria-haspopup="menu"
                aria-expanded={menuFor === task.id}
                onClick={(event) => {
                  event.stopPropagation();
                  setMenuFor((current) => (current === task.id ? null : task.id));
                }}
              >
                <Ellipsis size={14} aria-hidden="true" />
              </button>
              {menuFor === task.id ? (
                <div className="task-menu" role="menu">
                  {task.review ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuFor(null);
                        setReviewing(task);
                      }}
                    >
                      Review
                    </button>
                  ) : null}
                  {task.status === "queued" ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={clickUpStartBlock(task.clickup) !== null}
                      title={clickUpStartBlock(task.clickup) ?? undefined}
                      onClick={() => void act(() => runAgentTask(task, client))}
                    >
                      Start
                    </button>
                  ) : null}
                  {task.session ? (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuFor(null);
                        openSession(task);
                      }}
                    >
                      Open agent session
                    </button>
                  ) : null}
                  {task.status !== "done" ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={clickUpDoneBlock(task.clickup) !== null}
                      title={clickUpDoneBlock(task.clickup) ?? undefined}
                      onClick={() =>
                        void act(() =>
                          callTasks("set_status", { id: task.id, status: "done" }),
                        )
                      }
                    >
                      Mark done
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        void act(() =>
                          callTasks("set_status", { id: task.id, status: "queued" }),
                        )
                      }
                    >
                      Reopen
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMenuFor(null);
                      setEditing({ task, view: task.status !== "queued" });
                    }}
                  >
                    {task.status === "queued" ? "Edit" : "View"}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="task-menu-danger"
                    onClick={() => {
                      setMenuFor(null);
                      setConfirmDelete(task);
                    }}
                  >
                    Delete
                  </button>
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={confirmDelete !== null}
        title="Delete task?"
        message={`"${confirmDelete?.title ?? ""}" will be removed. Its agent session, if any, keeps running.`}
        confirmLabel="Delete"
        danger
        onClose={() => setConfirmDelete(null)}
        onConfirm={() => {
          const task = confirmDelete;
          setConfirmDelete(null);
          if (task) void act(() => callTasks("delete", { id: task.id }));
        }}
      />
      {editing ? (
        <NewTaskDialog edit={editing} onClose={() => setEditing(null)} />
      ) : null}
      {reviewing ? (
        <TaskReviewDialog
          task={reviewing}
          onClose={() => setReviewing(null)}
        />
      ) : null}
    </div>
  );
}
