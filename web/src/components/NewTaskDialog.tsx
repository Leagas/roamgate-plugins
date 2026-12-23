import { ArrowUpRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  clickUpStartBlock,
  type AgentTask,
} from "../../../shared/agentTasks";
import {
  clickUpTaskRef,
  type ClickUpSprintOptions,
  type ClickUpTask,
} from "../../../shared/clickup";
import {
  parseAgentIntegrations,
  type AgentIntegration,
} from "../agentIntegrations";
import { runAgentTask } from "../agentTaskActions";
import {
  callClickUp,
  callTasks,
  useIssueTrackers,
  type NewTaskRequest,
} from "../issueTrackers";
import { useStoreSelector } from "../store";
import { formatUiDate } from "../uiLocale";
import { useConnectionClient } from "../useConnectionClient";
import { ClickUpStatusPill } from "./ClickUpStatusPill";
import { CloseButton } from "./CloseButton";
import { focusDialogElement } from "./dialogFocus";
import { ThemedSelect } from "./ThemedSelect";
import "./NewTaskDialog.css";

/** Opens the dialog on a saved task; `view` makes every field read-only. */
export type NewTaskEdit = { task: AgentTask; view?: boolean };
type StartMode = "queue" | "now";
const NO_SPRINT = "none";
const CLICKUP_SAVE_TIMEOUT_MS = 65_000;

/** Pure form rules, exported for tests. */
export function canSaveTask(form: {
  title: string;
  start: StartMode;
  workspaceId: string;
  agent: string;
  /** Why ClickUp blocks a start; null when it does not. */
  startBlock: string | null;
}): boolean {
  if (!form.title.trim()) return false;
  return (
    form.start === "queue" ||
    (!!form.workspaceId && !!form.agent && !form.startBlock)
  );
}

/**
 * New, edit and view task dialog. A task linked to ClickUp, or created from
 * the ClickUp list, takes its title and description from ClickUp.
 */
export function NewTaskDialog({
  request,
  edit,
  onClose,
}: {
  request?: NewTaskRequest;
  edit?: NewTaskEdit;
  onClose: () => void;
}) {
  const client = useConnectionClient();
  const { clickup: clickUpConfig } = useIssueTrackers();
  const workspaces = useStoreSelector((state) => state.workspaces);
  const saved = edit?.task ?? null;
  const viewing = edit?.view === true;

  // The list may be stale, so the task is read again when the dialog opens.
  const [source, setSource] = useState<ClickUpTask | null>(
    saved ? null : (request?.clickup ?? null),
  );
  const sourceId = source?.id;
  const linked = source ?? saved?.clickup ?? null;
  const [ownTitle, setTitle] = useState(saved?.title ?? "");
  const [ownDescription, setDescription] = useState(saved?.description ?? "");
  const title = source?.name ?? ownTitle;
  const description = source?.description ?? ownDescription;
  const [prompt, setPrompt] = useState(saved?.prompt ?? "");
  const [createClickUp, setCreateClickUp] = useState(false);
  const [sprintId, setSprintId] = useState(NO_SPRINT);
  const [sprints, setSprints] = useState<ClickUpSprintOptions | null>(null);
  const [sprintError, setSprintError] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState(
    saved
      ? (saved.workspace_id ?? "")
      : (workspaces.find((workspace) => workspace.focused)?.workspace_id ?? ""),
  );
  const [agent, setAgent] = useState(saved?.agent ?? "");
  const [start, setStart] = useState<StartMode>("queue");
  const [agents, setAgents] = useState<AgentIntegration[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sourceId) return;
    let cancelled = false;
    callClickUp<ClickUpTask>("task", { id: sourceId })
      .then((task) => {
        if (!cancelled) setSource(task);
      })
      .catch((cause) => {
        if (!cancelled) setError((cause as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [sourceId]);

  useEffect(() => {
    if (!createClickUp || sprints) return;
    let cancelled = false;
    setSprintError(null);
    callClickUp<ClickUpSprintOptions>("sprints")
      .then((value) => {
        if (!cancelled) setSprints(value);
      })
      .catch((cause) => {
        if (!cancelled) setSprintError((cause as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [createClickUp, sprints]);

  useEffect(() => focusDialogElement(dialogRef.current), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, [busy, onClose]);

  useEffect(() => {
    let cancelled = false;
    void client
      .call("integration.list")
      .then((result) => {
        if (cancelled) return;
        const list = parseAgentIntegrations(result).filter((item) => item.available);
        setAgents(list);
        if (!viewing)
          setAgent((current) => current || list[0]?.target || "");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client, viewing]);

  const workspaceOptions = useMemo(() => {
    const options = workspaces.map((workspace) => ({
      value: workspace.workspace_id,
      label: workspace.cwd || workspace.label,
      detail: workspace.cwd ? workspace.label : undefined,
      keywords: [workspace.label, workspace.cwd ?? ""],
    }));
    // A saved workspace may be closed or belong to another server.
    if (workspaceId && !options.some((option) => option.value === workspaceId))
      options.push({
        value: workspaceId,
        label: `${workspaceId} (not open here)`,
        detail: undefined,
        keywords: [],
      });
    return options;
  }, [workspaces, workspaceId]);
  const agentOptions = useMemo(() => {
    const options = agents.map((item) => ({
      value: item.target,
      label: item.target,
      detail: item.label as string | undefined,
    }));
    if (agent && !options.some((option) => option.value === agent))
      options.push({ value: agent, label: agent, detail: undefined });
    return options;
  }, [agents, agent]);

  const startBlock = clickUpStartBlock(linked);
  // A refresh can close the gate after "Start now" was chosen.
  const startMode = startBlock ? "queue" : start;
  const valid = canSaveTask({
    title,
    start: startMode,
    workspaceId,
    agent,
    startBlock,
  });
  const contentLocked = viewing || linked !== null;
  const clickUpReady = clickUpConfig?.auth.state === "authenticated";
  const showPrompt = linked !== null || createClickUp;

  const submit = async () => {
    if (busy || viewing || !valid) return;
    setBusy(true);
    setError(null);
    const placement = {
      connection_id: client.connectionId,
      workspace_id: workspaceId || null,
      agent: agent || null,
      ...(showPrompt ? { prompt } : {}),
    };
    const content = contentLocked ? {} : { title, description };
    const clickUpFields = createClickUp
      ? {
          create_clickup: true,
          sprint_id: sprintId === NO_SPRINT ? null : sprintId,
        }
      : {};
    try {
      // ClickUp can take several requests, each with its own timeout.
      const task = saved
        ? await callTasks(
            "update",
            {
              id: saved.id,
              patch: { ...content, ...placement },
              ...clickUpFields,
            },
            CLICKUP_SAVE_TIMEOUT_MS,
          )
        : await callTasks(
            "create",
            {
              ...content,
              ...placement,
              ...clickUpFields,
              ...(source ? { clickup_task_id: source.id } : {}),
            },
            CLICKUP_SAVE_TIMEOUT_MS,
          );
      onClose();
      // The task is saved first, so a failed start leaves it queued.
      if (source && startMode === "now") void runAgentTask(task, client);
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onMouseDown={() => !busy && onClose()}>
      <div
        ref={dialogRef}
        className="modal new-task-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-task-title"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <div>
            <h2 id="new-task-title">
              {viewing ? "View task" : saved ? "Edit task" : "New task"}
            </h2>
            {viewing ? null : (
              <p className="new-task-subtitle">
                {linked
                  ? "The title and description come from ClickUp"
                  : "Tasks are queued; start one once its ClickUp task is Open"}
              </p>
            )}
          </div>
          <CloseButton onClick={onClose} />
        </div>

        {linked ? (
          <div className="new-task-clickup">
            <span className="clickup-mark" aria-hidden="true">
              C
            </span>
            <code>{clickUpTaskRef(linked)}</code>
            <ClickUpStatusPill task={linked} />
            {linked.url ? (
              <a href={linked.url} target="_blank" rel="noopener noreferrer">
                Open in ClickUp <ArrowUpRight size={12} aria-hidden="true" />
              </a>
            ) : null}
          </div>
        ) : null}

        <label className="new-task-field">
          <span>Title</span>
          <input
            value={title}
            maxLength={contentLocked ? undefined : 200}
            readOnly={contentLocked}
            disabled={viewing}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        <label className="new-task-field">
          <span>Description</span>
          <textarea
            rows={5}
            value={description}
            readOnly={contentLocked}
            disabled={viewing}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>

        {!contentLocked ? (
          <div className="new-task-create-clickup">
            <label
              className="new-task-check"
              title={clickUpReady ? undefined : "ClickUp is not connected"}
            >
              <input
                type="checkbox"
                checked={createClickUp}
                disabled={busy || !clickUpReady}
                onChange={(event) => setCreateClickUp(event.target.checked)}
              />
              <span>Create ClickUp Task</span>
            </label>
            {createClickUp ? (
              <div className="new-task-field">
                <span>Sprint (optional)</span>
                <ThemedSelect
                  aria-label="Sprint"
                  value={sprintId}
                  disabled={busy || !sprints}
                  options={[
                    { value: NO_SPRINT, label: "No sprint" },
                    ...(sprints?.sprints ?? []).map((sprint) => ({
                      value: sprint.id,
                      label:
                        sprint.id === sprints?.current_id
                          ? `${sprint.name} (selected sprint)`
                          : sprint.name,
                      detail: [sprint.start_at, sprint.due_at]
                        .map((date) => (date ? formatUiDate(date) : ""))
                        .filter(Boolean)
                        .join(" – "),
                      keywords: [sprint.name],
                    })),
                  ]}
                  searchPlaceholder="Search sprints"
                  emptyText="No sprints"
                  onChange={setSprintId}
                />
                {sprintError ? (
                  <span className="new-task-hint">{sprintError}</span>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {showPrompt ? (
          <label className="new-task-field">
            <span>Prompt (optional)</span>
            <textarea
              rows={2}
              value={prompt}
              disabled={viewing}
              placeholder="Extra instructions passed to /herdr after the task ID"
              onChange={(event) => setPrompt(event.target.value)}
            />
          </label>
        ) : null}

        <div className="new-task-pickers">
          <div className="new-task-field">
            <span>Workspace</span>
            <ThemedSelect
              aria-label="Workspace"
              value={workspaceId}
              options={workspaceOptions}
              disabled={viewing}
              placeholder="Choose a workspace"
              searchPlaceholder="Search workspaces"
              emptyText="No workspaces"
              onChange={setWorkspaceId}
            />
          </div>
          <div className="new-task-field">
            <span>Agent</span>
            <ThemedSelect
              aria-label="Agent"
              value={agent}
              options={agentOptions}
              disabled={viewing}
              placeholder={agents.length ? "Choose an agent" : "No agents detected"}
              searchPlaceholder="Search agents"
              emptyText="No agents detected"
              onChange={setAgent}
            />
          </div>
          {source ? (
            <div className="new-task-field">
              <span>Start</span>
              <ThemedSelect
                aria-label="Start"
                value={startMode}
                title={startBlock ?? undefined}
                disabled={startBlock !== null}
                options={[
                  { value: "queue", label: "Queue for later" },
                  { value: "now", label: "Start now" },
                ]}
                onChange={(value) => setStart(value as StartMode)}
              />
            </div>
          ) : null}
        </div>
        {source && startBlock ? (
          <p className="new-task-hint">{startBlock}</p>
        ) : null}

        {error ? (
          <div className="configuration-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <div className="modal-actions new-task-actions">
          {viewing ? (
            <button type="button" onClick={onClose}>
              Close
            </button>
          ) : (
            <button
              type="button"
              disabled={busy || !valid}
              onClick={() => void submit()}
            >
              {busy ? "Saving..." : saved ? "Save task" : "Create task"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
