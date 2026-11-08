import {
  ArrowDownWideNarrow,
  ArrowUpRight,
  Maximize2,
  Minimize2,
  PanelBottom,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clickUpTaskDone,
  clickUpTaskRef,
  isClickUpAuthError,
  type ClickUpSprintTasks,
  type ClickUpTask,
} from "../../../shared/clickup";
import {
  clickUpStatuses,
  filterClickUpTasks,
  type ClickUpFilters,
  type ClickUpSortField,
} from "../clickUpTasks";
import {
  callClickUp,
  openNewTask,
  requestClickUpSettings,
  setClickUpPanelExpanded,
  setClickUpPanelOpen,
  setJiraDock,
  useIssueTrackers,
} from "../issueTrackers";
import { relativeAge } from "../issueTrackerFormat";
import { jiraDockSize } from "../jiraDock";
import { formatUiDate } from "../uiLocale";
import { CloseButton } from "./CloseButton";
import { JiraPanelResizer, MultiSelect } from "./JiraIssuesPanel";
import { ThemedSelect } from "./ThemedSelect";
// The ClickUp panel shares the Jira panel's dock, layout and row styles.
import "./JiraIssuesPanel.css";
import "./IssueTrackerTopbar.css";
import "./ClickUpTasksPanel.css";

const SORT_LABELS: Record<ClickUpSortField, string> = {
  updated: "Updated",
  priority: "Priority",
  status: "Status",
};

/** ClickUp sends hex colors; anything else is ignored rather than styled. */
function safeColor(value: string | null): string | undefined {
  return value && /^#[0-9a-f]{3,8}$/i.test(value) ? value : undefined;
}

/** Tasks from the configured ClickUp sprint, docked beside the terminal. */
export function ClickUpTasksPanel() {
  const { clickup, jiraPanelExpanded: expanded, jiraDock } = useIssueTrackers();
  const dockSize = jiraDockSize(jiraDock);
  const listId = clickup?.sprint.list_id ?? null;
  const userId = clickup?.auth.user_id ?? null;
  const [includeClosed, setIncludeClosed] = useState(false);
  const [filters, setFilters] = useState<ClickUpFilters>({
    assignee: "any",
    sort: "updated",
  });
  const [text, setText] = useState("");
  const [result, setResult] = useState<ClickUpSprintTasks | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    try {
      const value = await callClickUp<ClickUpSprintTasks>("tasks", {
        include_closed: includeClosed,
      });
      if (id === request.current) setResult(value);
    } catch (cause) {
      // Keep the last results; show the error inline.
      if (id === request.current) setError((cause as Error).message);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [includeClosed]);

  // Refetch when the sprint changes or closed tasks are toggled.
  useEffect(() => {
    if (!listId) return;
    void load();
  }, [load, listId]);

  // Debounce typed search into the filters.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setFilters((current) =>
        (current.text ?? "") === text.trim()
          ? current
          : { ...current, text: text.trim() || undefined },
      );
    }, 200);
    return () => window.clearTimeout(timer);
  }, [text]);

  const all = useMemo(() => result?.tasks ?? [], [result]);
  const tasks = useMemo(
    () => filterClickUpTasks(all, filters, userId),
    [all, filters, userId],
  );
  const statusOptions = useMemo(
    () => [...new Set([...clickUpStatuses(all), ...(filters.statuses ?? [])])],
    [all, filters.statuses],
  );
  const patchFilters = (patch: Partial<ClickUpFilters>) =>
    setFilters((current) => ({ ...current, ...patch }));

  const sprint = result?.sprint;
  const sprintName = sprint?.name ?? clickup?.sprint.name ?? listId ?? "";
  const dates = [sprint?.start_at, sprint?.due_at]
    .map((value) => (value ? formatUiDate(value) : ""))
    .filter(Boolean)
    .join(" – ");

  return (
    <>
      {!expanded ? (
        <JiraPanelResizer
          dock={jiraDock.dock}
          size={dockSize}
          label="ClickUp sprint"
        />
      ) : null}
      <aside
        className={`jira-panel clickup-panel jira-panel-dock-${jiraDock.dock} ${expanded ? "is-expanded" : ""}`}
        aria-label="ClickUp sprint tasks"
        style={
          expanded
            ? undefined
            : jiraDock.dock === "right"
              ? { width: dockSize }
              : { height: dockSize }
        }
      >
        <div className="jira-panel-head">
          <span className="clickup-mark clickup-mark-panel" aria-hidden="true">
            C
          </span>
          <h2>ClickUp sprint</h2>
          {sprintName ? (
            <span className="jira-panel-site" title={sprintName}>
              · {sprintName}
            </span>
          ) : null}
          <span className="jira-panel-spacer" />
          <span className="jira-panel-count" aria-live="polite">
            {loading
              ? "Loading..."
              : tasks.length === all.length
                ? `${all.length} tasks`
                : `${tasks.length} of ${all.length} tasks`}
          </span>
          <button
            type="button"
            className="jira-icon-button"
            aria-label="Refresh tasks"
            title="Refresh tasks"
            disabled={loading}
            onClick={() => void load()}
          >
            <RefreshCw size={14} aria-hidden="true" />
          </button>
          {!expanded ? (
            <button
              type="button"
              className="jira-icon-button"
              title={
                jiraDock.dock === "right" ? "Dock at bottom" : "Dock at right"
              }
              aria-label={
                jiraDock.dock === "right"
                  ? "Dock ClickUp sprint at bottom"
                  : "Dock ClickUp sprint at right"
              }
              onClick={() =>
                setJiraDock(jiraDock.dock === "right" ? "bottom" : "right")
              }
            >
              {jiraDock.dock === "right" ? (
                <PanelBottom size={14} aria-hidden="true" />
              ) : (
                <PanelRight size={14} aria-hidden="true" />
              )}
            </button>
          ) : null}
          <button
            type="button"
            className="jira-icon-button"
            aria-label={
              expanded ? "Dock ClickUp sprint" : "Expand ClickUp sprint"
            }
            title={
              expanded
                ? "Dock beside the terminal"
                : "Pop out to fill the workspace"
            }
            onClick={() => setClickUpPanelExpanded(!expanded)}
          >
            {expanded ? (
              <Minimize2 size={14} aria-hidden="true" />
            ) : (
              <Maximize2 size={14} aria-hidden="true" />
            )}
          </button>
          <CloseButton
            label="Close ClickUp sprint"
            onClick={() => setClickUpPanelOpen(false)}
          />
        </div>

        <div className="jira-filters">
          <label className="jira-search">
            <Search size={13} aria-hidden="true" />
            <input
              aria-label="Search tasks"
              placeholder="Search name, ID or tag..."
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
          <MultiSelect
            label="Status"
            options={statusOptions}
            value={filters.statuses ?? []}
            onChange={(value) =>
              patchFilters({ statuses: value.length ? value : undefined })
            }
          />
          <div
            className={`jira-assignee ${filters.assignee && filters.assignee !== "any" ? "is-set" : ""}`}
          >
            <ThemedSelect
              className="jira-filter-select"
              aria-label="Assignee"
              value={filters.assignee ?? "any"}
              options={[
                ...(userId ? [{ value: "me", label: "Assignee: Me" }] : []),
                { value: "unassigned", label: "Assignee: Unassigned" },
                { value: "any", label: "Assignee: Anyone" },
              ]}
              onChange={(value) =>
                patchFilters({ assignee: value as ClickUpFilters["assignee"] })
              }
            />
          </div>
          <ThemedSelect
            className="jira-filter-select"
            aria-label="Sort by"
            icon={<ArrowDownWideNarrow size={13} aria-hidden="true" />}
            value={filters.sort ?? "updated"}
            options={Object.entries(SORT_LABELS).map(([value, label]) => ({
              value,
              label,
            }))}
            onChange={(value) =>
              patchFilters({ sort: value as ClickUpSortField })
            }
          />
          <button
            type="button"
            className={`jira-filter ${includeClosed ? "is-set" : ""}`}
            aria-pressed={includeClosed}
            title="Include closed tasks"
            onClick={() => setIncludeClosed((value) => !value)}
          >
            Closed
          </button>
        </div>

        {error ? (
          <div className="jira-panel-error" role="alert">
            <span>{error}</span>
            <button type="button" onClick={() => void load()}>
              Retry
            </button>
            {isClickUpAuthError(error) || error.includes("Configuration ›") ? (
              <button type="button" onClick={requestClickUpSettings}>
                Open ClickUp settings
              </button>
            ) : null}
          </div>
        ) : null}

        <ul className="jira-issue-list" aria-busy={loading}>
          {!loading && !error && tasks.length === 0 ? (
            <li className="jira-issue-empty">
              {all.length ? "No tasks match." : "This sprint has no tasks."}
            </li>
          ) : null}
          {tasks.map((task) => (
            <TaskRow key={task.id} task={task} />
          ))}
        </ul>

        <div className="jira-panel-footer">
          <span>{dates || (sprint?.folder ?? "")}</span>
          {result?.truncated ? (
            <span className="clickup-truncated">
              Showing the first {all.length} tasks
            </span>
          ) : null}
          <span className="jira-panel-spacer" />
          {sprint?.url ? (
            <a href={sprint.url} target="_blank" rel="noopener noreferrer">
              Open sprint in ClickUp{" "}
              <ArrowUpRight size={12} aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </aside>
    </>
  );
}

function TaskRow({ task }: { task: ClickUpTask }) {
  const ref = clickUpTaskRef(task);
  const color = safeColor(task.status_color);
  return (
    <li className={`jira-issue ${clickUpTaskDone(task) ? "is-done" : ""}`}>
      <div className="jira-issue-main">
        <div className="jira-issue-meta">
          <code>{ref}</code>
          {task.parent ? <span>subtask</span> : null}
          {task.priority ? (
            <span className="clickup-priority" data-priority={task.priority}>
              · {task.priority}
            </span>
          ) : null}
          {task.points !== null ? <span>· {task.points} pts</span> : null}
          {task.tags.map((tag) => (
            <span key={tag} className="clickup-tag">
              {tag}
            </span>
          ))}
        </div>
        <strong className="jira-issue-summary">{task.name}</strong>
        <div className="jira-issue-meta">
          <span
            className="jira-status-pill clickup-status"
            style={
              color
                ? ({ "--clickup-status": color } as React.CSSProperties)
                : undefined
            }
          >
            {task.status}
          </span>
          {task.assignees.map((person) => (
            <span
              key={person.id || person.name}
              className="jira-avatar"
              title={person.name}
            >
              {person.initials}
            </span>
          ))}
          {task.due_at ? <span>due {formatUiDate(task.due_at)}</span> : null}
          {task.updated_at ? (
            <span>updated {relativeAge(task.updated_at)}</span>
          ) : null}
        </div>
      </div>
      <div className="jira-issue-actions">
        {task.url ? (
          <a
            className="jira-icon-button"
            href={task.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${ref} in ClickUp`}
            title="Open in ClickUp"
          >
            <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        ) : null}
        <button
          type="button"
          className="jira-add-task"
          onClick={() =>
            openNewTask({ issue: null, mode: "blank", clickup: task })
          }
        >
          <Plus size={13} aria-hidden="true" /> Task
        </button>
      </div>
    </li>
  );
}
