import type { CSSProperties } from "react";
import type { ClickUpTask } from "../../../shared/clickup";
import { clickUpColor } from "../clickUpTasks";
import "./ClickUpStatusPill.css";

/** A ClickUp task's status in its ClickUp color; always read-only. */
export function ClickUpStatusPill({
  task,
}: {
  task: Pick<ClickUpTask, "status" | "status_color">;
}) {
  const color = clickUpColor(task.status_color);
  return (
    <span
      className="clickup-status"
      title={`ClickUp status: ${task.status}`}
      style={
        color ? ({ "--clickup-status": color } as CSSProperties) : undefined
      }
    >
      {task.status}
    </span>
  );
}
