import { SquareCheck } from "lucide-react";
import {
  activeTaskBadge,
  clickUpPanelAvailable,
  issuePanelsVisible,
  jiraPanelAvailable,
  toggleClickUpPanel,
  toggleJiraPanel,
  toggleTasksPanel,
  useIssueTrackers,
} from "../issueTrackers";
import "./IssueTrackerTopbar.css";

/** Jira, ClickUp and Tasks toggles in the desktop top bar (AC28, AC43, AC44). */
export function IssueTrackerTopbar() {
  const {
    jira,
    clickup,
    tasks,
    jiraPanelOpen,
    clickUpPanelOpen,
    tasksPanelOpen,
  } = useIssueTrackers();
  if (!issuePanelsVisible(jira, clickup)) return null;
  const badge = activeTaskBadge(tasks);
  return (
    <>
      {jiraPanelAvailable(jira) ? (
        <button
          type="button"
          className={`topbar-button issue-tracker-entry ${jiraPanelOpen ? "is-active" : ""}`}
          aria-pressed={jiraPanelOpen}
          title={jiraPanelOpen ? "Close Jira issues" : "Open Jira issues"}
          onClick={toggleJiraPanel}
        >
          <span className="topbar-jira-mark" aria-hidden="true">
            J
          </span>
          <span>Jira</span>
        </button>
      ) : null}
      {clickUpPanelAvailable(jira, clickup) ? (
        <button
          type="button"
          className={`topbar-button issue-tracker-entry ${clickUpPanelOpen ? "is-active" : ""}`}
          aria-pressed={clickUpPanelOpen}
          title={
            clickUpPanelOpen ? "Close ClickUp sprint" : "Open ClickUp sprint"
          }
          onClick={toggleClickUpPanel}
        >
          <span className="clickup-mark" aria-hidden="true">
            C
          </span>
          <span>ClickUp</span>
        </button>
      ) : null}
      <button
        type="button"
        className={`topbar-button issue-tracker-entry ${tasksPanelOpen ? "is-active" : ""}`}
        aria-pressed={tasksPanelOpen}
        title={tasksPanelOpen ? "Hide Tasks" : "Show Tasks"}
        aria-label={badge > 0 ? `Tasks, ${badge} active` : "Tasks"}
        onClick={toggleTasksPanel}
      >
        <SquareCheck size={15} aria-hidden="true" />
        <span>Tasks</span>
        {badge > 0 ? (
          <span className="topbar-task-badge" aria-hidden="true">
            {badge}
          </span>
        ) : null}
      </button>
    </>
  );
}
