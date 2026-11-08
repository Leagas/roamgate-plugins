import { ChevronDown } from "lucide-react";
import { useEffect, useRef } from "react";
import { setIssueDockSize } from "../issueTrackers";
import {
  ISSUE_DOCK_KEYBOARD_STEP,
  clampIssueDockSize,
} from "../issueDock";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import "./IssuePanel.css";

// Shared by the issue tracker panels docked beside the terminal.

export function MultiSelect({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: string[];
  value: string[];
  disabled?: boolean;
  onChange: (value: string[]) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`issue-panel-filter ${value.length ? "is-set" : ""}`}
          disabled={disabled}
          aria-label={`${label} filter${value.length ? `, ${value.length} selected` : ""}`}
        >
          {label}
          {value.length ? <strong>{value.length}</strong> : null}
          <ChevronDown size={12} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="issue-panel-multiselect" align="start" aria-label={label}>
        {options.length === 0 ? (
          <p className="issue-panel-multiselect-empty">No options yet.</p>
        ) : null}
        {options.map((option) => (
          <label key={option}>
            <input
              type="checkbox"
              checked={value.includes(option)}
              onChange={(event) =>
                onChange(
                  event.target.checked
                    ? [...value, option]
                    : value.filter((entry) => entry !== option),
                )
              }
            />
            {option}
          </label>
        ))}
        {value.length ? (
          <button type="button" className="issue-panel-multiselect-clear" onClick={() => onChange([])}>
            Clear
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Drag or arrow-key resizer between the terminal and the docked panel, like
 * the Inspector's (AC29). Measures the workspace surfaces it sits in.
 */
export function IssuePanelResizer({
  dock,
  size,
  label,
}: {
  dock: "right" | "bottom";
  size: number;
  /** Names the docked panel. */
  label: string;
}) {
  const frame = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );
  const bounds = (element: HTMLElement) =>
    element.parentElement?.getBoundingClientRect() ?? { width: 0, height: 0 };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const { width, height } = bounds(event.currentTarget);
    const startX = event.clientX;
    const startY = event.clientY;
    const startSize = clampIssueDockSize(dock, size, width, height);
    let finalSize = startSize;
    const onMove = (move: PointerEvent) => {
      finalSize = clampIssueDockSize(
        dock,
        startSize +
          (dock === "right" ? startX - move.clientX : startY - move.clientY),
        width,
        height,
      );
      if (frame.current !== null) return;
      frame.current = requestAnimationFrame(() => {
        frame.current = null;
        setIssueDockSize(finalSize);
      });
    };
    const finish = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      if (frame.current !== null) {
        cancelAnimationFrame(frame.current);
        frame.current = null;
      }
      setIssueDockSize(finalSize, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const increase = dock === "right" ? event.key === "ArrowLeft" : event.key === "ArrowUp";
    const decrease = dock === "right" ? event.key === "ArrowRight" : event.key === "ArrowDown";
    if (!increase && !decrease) return;
    event.preventDefault();
    const { width, height } = bounds(event.currentTarget);
    setIssueDockSize(
      clampIssueDockSize(
        dock,
        clampIssueDockSize(dock, size, width, height) +
          (increase ? ISSUE_DOCK_KEYBOARD_STEP : -ISSUE_DOCK_KEYBOARD_STEP),
        width,
        height,
      ),
      true,
    );
  };

  return (
    <div
      className={`issue-panel-resizer issue-panel-resizer-${dock}`}
      role="separator"
      aria-label={`Resize ${dock} ${label}`}
      aria-orientation={dock === "right" ? "vertical" : "horizontal"}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}
