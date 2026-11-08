import { SquareCheck } from "lucide-react";
import {
  activeTaskBadge,
  clickUpPanelAvailable,
  issuePanelsVisible,
  toggleClickUpPanel,
  toggleTasksPanel,
  useIssueTrackers,
} from "../issueTrackers";
import "./IssueTrackerTopbar.css";

/** ClickUp and Tasks toggles in the desktop top bar (AC43, AC44). */
export function IssueTrackerTopbar() {
  const { clickup, tasks, clickUpPanelOpen, tasksPanelOpen } =
    useIssueTrackers();
  if (!issuePanelsVisible(clickup)) return null;
  const badge = activeTaskBadge(tasks);
  return (
    <>
      {clickUpPanelAvailable(clickup) ? (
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
