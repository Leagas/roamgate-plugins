import { useEffect, useRef, useState } from "react";
import type { AgentTask, AgentTaskReview } from "../../../shared/agentTasks";
import { submitTaskReview } from "../agentTaskActions";
import { callTasks } from "../issueTrackers";
import { useConnectionClient } from "../useConnectionClient";
import { CloseButton } from "./CloseButton";
import { focusDialogElement } from "./dialogFocus";
import "./NewTaskDialog.css";
import "./TaskReviewDialog.css";

/**
 * Answers the decisions a stopped orchestrator run is waiting for, or approves
 * what it lists, such as acceptance criteria.
 */
export function TaskReviewDialog({
  task,
  onClose,
}: {
  task: AgentTask;
  onClose: () => void;
}) {
  const client = useConnectionClient();
  const [review, setReview] = useState<AgentTaskReview | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => focusDialogElement(dialogRef.current), []);
  useEffect(() => {
    let cancelled = false;
    callTasks<AgentTaskReview>("review_get", { id: task.id })
      .then((value) => {
        if (cancelled) return;
        setReview(value);
        setAnswers(value.answers);
      })
      .catch((cause) => {
        if (!cancelled) setError((cause as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [task.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || busy) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, [busy, onClose]);

  const answered = Object.values(answers).some((answer) => answer.trim());

  const approval = review?.approval ?? null;

  const submit = async (approve?: string) => {
    if (busy || answered === (approve !== undefined)) return;
    setBusy(true);
    setError(null);
    try {
      await submitTaskReview(
        task,
        approve === undefined ? { answers } : { approve },
        client,
      );
      onClose();
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  };

  return (
    // No close on an outside click: it would lose typed answers.
    <div className="modal-backdrop">
      <div
        ref={dialogRef}
        className="modal new-task-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="task-review-title"
        tabIndex={-1}
      >
        <div className="modal-head">
          <div>
            <h2 id="task-review-title">Review: {task.title}</h2>
            {review?.why ? (
              <p className="new-task-subtitle">{review.why}</p>
            ) : null}
          </div>
          <CloseButton onClick={onClose} />
        </div>

        {!review && !error ? <p className="new-task-hint">Loading...</p> : null}
        {approval ? (
          <p className="new-task-hint">
            {approval.approved
              ? "Approved, waiting for the agent to pick it up. "
              : null}
            Approve these as they are, or write what should change. The agent
            works your changes in, then asks for approval again.
          </p>
        ) : null}

        {review?.questions.map((question) => (
          <div key={question.id} className="new-task-field">
            <span className="task-review-question">
              {question.question}
              {approval && question.optional ? null : (
                <small>
                  {question.file}
                  {question.optional ? " · optional" : ""}
                </small>
              )}
            </span>
            {question.proposed ? (
              <p className="task-review-proposed">
                Proposed: {question.proposed}
              </p>
            ) : null}
            <textarea
              aria-label={question.question}
              rows={approval ? 1 : 2}
              placeholder={approval ? "Change (optional)" : undefined}
              maxLength={4000}
              value={answers[question.id] ?? ""}
              onChange={(event) =>
                setAnswers((current) => ({
                  ...current,
                  [question.id]: event.target.value,
                }))
              }
            />
            {question.proposed && !answers[question.id]?.trim() ? (
              <button
                type="button"
                className="ghost task-review-accept"
                onClick={() =>
                  setAnswers((current) => ({
                    ...current,
                    [question.id]: question.proposed ?? "",
                  }))
                }
              >
                Use proposed
              </button>
            ) : null}
          </div>
        ))}

        {review?.files.map((file) => (
          <details key={file.path} className="task-review-file">
            <summary>{file.path}</summary>
            <pre>{file.content}</pre>
          </details>
        ))}

        {error ? (
          <div className="configuration-error" role="alert">
            <span>{error}</span>
          </div>
        ) : null}

        <div className="modal-actions new-task-actions">
          <button
            type="button"
            className="ghost"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className={approval ? "ghost" : undefined}
            disabled={busy || !answered}
            onClick={() => void submit()}
          >
            {approval
              ? "Request changes"
              : busy
                ? "Saving..."
                : "Save decisions"}
          </button>
          {approval ? (
            <button
              type="button"
              disabled={busy || answered}
              title={
                answered ? "Clear your changes to approve as is" : undefined
              }
              onClick={() => void submit(approval.id)}
            >
              {busy ? "Saving..." : "Approve"}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
