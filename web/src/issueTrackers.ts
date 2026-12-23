import { useEffect, useSyncExternalStore } from "react";
import {
  activeAgentTaskCount,
  type AgentTask,
  type AgentTaskSnapshot,
} from "../../shared/agentTasks";
import type {
  ClickUpConfigUpdate,
  ClickUpConfigView,
  ClickUpTask,
} from "../../shared/clickup";
import { bridge, type ConnectionStatus } from "./api";
import { roamgateLocalStorage } from "./browserStorage";
import {
  readIssueDock,
  withIssueDockSize,
  writeIssueDock,
  type IssueDockPreferences,
} from "./issueDock";

// ClickUp and agent tasks are bridge-global: one subscription shared by the
// top bar, sidebar, panels and dialogs, refetched on reconnect, never
// replayed.

export type NewTaskRequest = {
  /** Links the new task to this ClickUp task. */
  clickup?: ClickUpTask;
};

export type IssueTrackerState = {
  connectionStatus: ConnectionStatus;
  /** The bridge serves agent tasks. */
  supported: boolean;
  clickupSupported: boolean;
  clickup: ClickUpConfigView | null;
  clickupError: string | null;
  tasks: AgentTask[];
  tasksRevision: number;
  tasksError: string | null;
  /** UI state shared across the shell. */
  clickUpPanelOpen: boolean;
  /** Whether the docked issue panel fills the workspace. */
  issuePanelExpanded: boolean;
  /** Right or bottom dock and its sizes, kept in this browser (AC29). */
  issueDock: IssueDockPreferences;
  tasksPanelOpen: boolean;
  selectedTaskId: string | null;
  newTask: NewTaskRequest | null;
  clickUpSettingsRequested: number;
};

let state: IssueTrackerState = {
  connectionStatus: "connecting",
  supported: false,
  clickupSupported: false,
  clickup: null,
  clickupError: null,
  tasks: [],
  tasksRevision: -1,
  tasksError: null,
  clickUpPanelOpen: false,
  issuePanelExpanded: false,
  issueDock: readIssueDock(roamgateLocalStorage),
  tasksPanelOpen: true,
  selectedTaskId: null,
  newTask: null,
  clickUpSettingsRequested: 0,
};
const listeners = new Set<() => void>();
let users = 0;
let socketEpoch = 0;
let disconnect: (() => void) | undefined;

function publish(patch: Partial<IssueTrackerState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function readIssueTrackerState() {
  return state;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Issue tracker and Tasks UI shows only when a tracker is on (AC63). */
export function issuePanelsVisible(
  clickup: Pick<ClickUpConfigView, "enabled"> | null,
): boolean {
  return clickup?.enabled === true;
}

/** The ClickUp panel needs a token and a sprint. */
export function clickUpPanelAvailable(
  clickup: ClickUpConfigView | null,
): boolean {
  return (
    !!clickup &&
    clickup.enabled &&
    clickup.auth.state === "authenticated" &&
    !!clickup.sprint.list_id
  );
}

function acceptTasks(snapshot: AgentTaskSnapshot) {
  if (snapshot.revision < state.tasksRevision) return;
  publish({
    tasks: snapshot.tasks,
    tasksRevision: snapshot.revision,
    tasksError: null,
  });
}

export async function refreshClickUpConfig() {
  const epoch = socketEpoch;
  try {
    const clickup = (await bridge.call(
      "bridge.clickup.config.get",
    )) as ClickUpConfigView;
    if (epoch === socketEpoch) publish({ clickup, clickupError: null });
  } catch (error) {
    if (epoch === socketEpoch)
      publish({ clickupError: (error as Error).message });
  }
}

export async function refreshAgentTasks() {
  const epoch = socketEpoch;
  try {
    const snapshot = (await bridge.call(
      "bridge.tasks.list",
    )) as AgentTaskSnapshot;
    if (epoch === socketEpoch) acceptTasks(snapshot);
  } catch (error) {
    if (epoch === socketEpoch)
      publish({ tasksError: (error as Error).message });
  }
}

/** Reads linked tasks from ClickUp again; changes arrive as a task push. */
export async function refreshLinkedTasks() {
  const epoch = socketEpoch;
  try {
    await bridge.call("bridge.tasks.refresh");
    if (epoch === socketEpoch) publish({ tasksError: null });
  } catch (error) {
    if (epoch === socketEpoch)
      publish({ tasksError: (error as Error).message });
  }
}

export function startIssueTrackerClient() {
  users++;
  if (users === 1) {
    const offTasks = bridge.onAgentTasks(acceptTasks);
    const offStatus = bridge.onStatus((connectionStatus) => {
      socketEpoch++;
      publish({ connectionStatus });
      if (connectionStatus !== "connected") return;
      const capabilities = bridge.hello?.capabilities ?? {};
      const supported = capabilities.agent_tasks === true;
      const clickupSupported = capabilities.clickup_integration === true;
      // A new socket may reach a restarted bridge with lower revisions.
      publish({ supported, clickupSupported, tasksRevision: -1 });
      if (clickupSupported) void refreshClickUpConfig();
      if (supported) void refreshAgentTasks();
    });
    disconnect = () => {
      offTasks();
      offStatus();
    };
  }
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    if (--users === 0) {
      socketEpoch++;
      disconnect?.();
      disconnect = undefined;
    }
  };
}

export function useIssueTrackers() {
  useEffect(startIssueTrackerClient, []);
  return useSyncExternalStore(subscribe, readIssueTrackerState);
}

export async function updateClickUpConfig(
  update: ClickUpConfigUpdate,
): Promise<ClickUpConfigView> {
  const clickup = (await bridge.call(
    "bridge.clickup.config.update",
    update as Record<string, unknown>,
  )) as ClickUpConfigView;
  publish({ clickup, clickupError: null });
  return clickup;
}

export async function callClickUp<T>(
  method: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  const result = (await bridge.call(`bridge.clickup.${method}`, params)) as T;
  if (
    method === "test" ||
    method === "config.remove" ||
    method === "config.get"
  )
    publish({ clickup: result as ClickUpConfigView, clickupError: null });
  // A fetch can change the auth state (a rejected token) or the sprint name.
  if (method === "tasks") void refreshClickUpConfig();
  return result;
}

export async function callTasks<T = AgentTask>(
  method: string,
  params: Record<string, unknown>,
  timeoutMs?: number,
): Promise<T> {
  return (await bridge.call(`bridge.tasks.${method}`, params, timeoutMs)) as T;
}

export function activeTaskBadge(tasks: readonly AgentTask[]): number {
  return activeAgentTaskCount(tasks);
}

// UI actions shared across components.
export function setClickUpPanelOpen(open: boolean) {
  publish(
    open
      ? { clickUpPanelOpen: true }
      : { clickUpPanelOpen: false, issuePanelExpanded: false },
  );
}
export function toggleClickUpPanel() {
  setClickUpPanelOpen(!state.clickUpPanelOpen);
}
export function setClickUpPanelExpanded(expanded: boolean) {
  publish({ issuePanelExpanded: expanded, clickUpPanelOpen: true });
}
export function setIssueDock(dock: IssueDockPreferences["dock"]) {
  const issueDock = { ...state.issueDock, dock };
  writeIssueDock(roamgateLocalStorage, issueDock);
  publish({ issueDock });
}
/** Live resize; pass `persist` once the drag or key press ends. */
export function setIssueDockSize(size: number, persist = false) {
  const issueDock = withIssueDockSize(state.issueDock, size);
  if (persist) writeIssueDock(roamgateLocalStorage, issueDock);
  publish({ issueDock });
}
export function toggleTasksPanel() {
  publish({ tasksPanelOpen: !state.tasksPanelOpen });
}
export function openNewTask(request: NewTaskRequest) {
  publish({ newTask: request });
}
export function closeNewTask() {
  publish({ newTask: null });
}
export function selectTask(id: string | null) {
  publish({ selectedTaskId: id });
}
/** Asks the shell to open Configuration › Integrations › ClickUp. */
export function requestClickUpSettings() {
  publish({ clickUpSettingsRequested: state.clickUpSettingsRequested + 1 });
}
