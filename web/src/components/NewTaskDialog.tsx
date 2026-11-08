import { useEffect, useMemo, useRef, useState } from "react";
import type { AgentTask } from "../../../shared/agentTasks";
import {
  parseAgentIntegrations,
  type AgentIntegration,
} from "../agentIntegrations";
import { clickUpTaskRef } from "../../../shared/clickup";
import { defaultClickUpPrompt } from "../clickUpTasks";
import {
  callTasks,
  runAgentTask,
  type NewTaskRequest,
} from "../issueTrackers";
import { useStoreSelector } from "../store";
import { useConnectionClient } from "../useConnectionClient";
import { CloseButton } from "./CloseButton";
import { focusDialogElement } from "./dialogFocus";
import { ThemedSelect } from "./ThemedSelect";
import "./NewTaskDialog.css";

export type NewTaskEdit = { task: AgentTask };
type StartMode = "queue" | "now";

/** Pure form rules, exported for tests (AC60). */
export function canCreateTask(form: {
  title: string;
  prompt: string;
  start: StartMode;
  workspaceId: string;
  agent: string;
}): boolean {
  if (!form.title.trim() || !form.prompt.trim()) return false;
  if (form.start === "now" && (!form.workspaceId || !form.agent)) return false;
  return true;
}

/** New task / Edit task dialog (AC50–AC60). */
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
  const workspaces = useStoreSelector((state) => state.workspaces);
  const editing = edit?.task ?? null;

  // A ClickUp task prefills the form; the task is not linked to it.
  const clickUpTask = editing ? null : (request?.clickup ?? null);
  const [title, setTitle] = useState(
    editing?.title ?? clickUpTask?.name ?? "",
  );
  const [prompt, setPrompt] = useState(
    () =>
      editing?.prompt ??
      (clickUpTask ? defaultClickUpPrompt(clickUpTask) : ""),
  );
  const [workspaceId, setWorkspaceId] = useState(
    editing?.workspace_id ??
      workspaces.find((workspace) => workspace.focused)?.workspace_id ??
      "",
  );
  const [agent, setAgent] = useState(editing?.agent ?? "");
  const [start, setStart] = useState<StartMode>("queue");
  const [agents, setAgents] = useState<AgentIntegration[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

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
        setAgent((current) => current || list[0]?.target || "");
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [client]);

  const workspaceOptions = useMemo(
    () =>
      workspaces.map((workspace) => ({
        value: workspace.workspace_id,
        label: workspace.cwd || workspace.label,
        detail: workspace.cwd ? workspace.label : undefined,
        keywords: [workspace.label, workspace.cwd ?? ""],
      })),
    [workspaces],
  );

  const valid = canCreateTask({ title, prompt, start, workspaceId, agent });

  const submit = async (draft: boolean) => {
    if (busy || (!draft && !valid) || (draft && (!title.trim() || !prompt.trim())))
      return;
    setBusy(true);
    setError(null);
    const fields = {
      title,
      prompt,
      connection_id: client.connectionId,
      workspace_id: workspaceId || null,
      agent: agent || null,
    };
    try {
      let task: AgentTask;
      if (editing) {
        task = await callTasks("update", {
          id: editing.id,
          patch: { ...fields, status: draft ? "draft" : "queued" },
        });
      } else {
        task = await callTasks("create", {
          ...fields,
          status: draft ? "draft" : "queued",
        });
      }
      onClose();
      // The task is saved first, so a failed start leaves it queued (AC59).
      if (!draft && start === "now") void runAgentTask(task, client);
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
            <h2 id="new-task-title">{editing ? "Edit task" : "New task"}</h2>
            <p className="new-task-subtitle">
              Create a task now; hand it to an agent now or later
            </p>
          </div>
          <CloseButton onClick={onClose} />
        </div>

        <label className="new-task-field">
          <span>Title</span>
          <input
            value={title}
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        <label className="new-task-field">
          <span>Prompt</span>
          <textarea
            rows={5}
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
          />
        </label>

        <div className="new-task-pickers">
          <div className="new-task-field">
            <span>Workspace</span>
            <ThemedSelect
              aria-label="Workspace"
              value={workspaceId}
              options={workspaceOptions}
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
              options={agents.map((item) => ({
                value: item.target,
                label: item.target,
                detail: item.label,
              }))}
              placeholder={agents.length ? "Choose an agent" : "No agents detected"}
              searchPlaceholder="Search agents"
              emptyText="No agents detected"
              onChange={setAgent}
            />
          </div>
          <div className="new-task-field">
            <span>Start</span>
            <ThemedSelect
              aria-label="Start"
              value={start}
              options={[
                { value: "queue", label: "Queue for later" },
                { value: "now", label: "Start now" },
              ]}
              onChange={(value) => setStart(value as StartMode)}
            />
          </div>
        </div>

        {error ? (
          <div className="configuration-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <div className="modal-actions new-task-actions">
          <span className="new-task-linked">
            {clickUpTask ? `From ClickUp ${clickUpTaskRef(clickUpTask)}` : ""}
          </span>
          <button
            type="button"
            className="ghost"
            disabled={busy || !title.trim() || !prompt.trim()}
            onClick={() => void submit(true)}
          >
            Save as draft
          </button>
          <button
            type="button"
            disabled={busy || !valid}
            onClick={() => void submit(false)}
          >
            {editing ? "Save task" : "Create task"}
          </button>
        </div>
      </div>
    </div>
  );
}
