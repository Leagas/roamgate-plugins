import { ChevronRight, CircleDot } from "lucide-react";
import { useState } from "react";
import type { ClickUpConfigView } from "../../../shared/clickup";
import { updateClickUpConfig, useIssueTrackers } from "../issueTrackers";
import "./IssueTrackersSettings.css";

export function clickUpStatusLine(clickup: ClickUpConfigView | null): {
  text: string;
  tone: "success" | "error" | "muted";
} {
  if (!clickup || clickup.auth.state === "not_configured")
    return { text: "Not configured", tone: "muted" };
  if (clickup.auth.state === "error")
    return { text: "Token rejected", tone: "error" };
  const sprint = clickup.sprint.list_id
    ? (clickup.sprint.name ?? `sprint ${clickup.sprint.list_id}`)
    : "no sprint chosen";
  return {
    text: [
      clickup.auth.account ?? "Token set",
      clickup.token.source === "env" ? "token from environment" : null,
      sprint,
    ]
      .filter(Boolean)
      .join(" · "),
    tone: clickup.sprint.list_id ? "success" : "muted",
  };
}

export function TrackerMark({
  kind,
}: {
  kind: "clickup" | "linear" | "github";
}) {
  return (
    <span className="issue-tracker-mark" data-kind={kind} aria-hidden="true">
      {kind === "clickup" ? (
        "C"
      ) : kind === "linear" ? (
        "L"
      ) : (
        <CircleDot size={15} />
      )}
    </span>
  );
}

/** Configuration › Integrations › Issue trackers (AC7–AC13). */
export function IssueTrackersSettings({
  onConfigureClickUp,
}: {
  onConfigureClickUp: () => void;
}) {
  const { clickup, clickupError, clickupSupported, connectionStatus } =
    useIssueTrackers();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clickUpStatus = clickUpStatusLine(clickup);
  const clickUpReady = clickupSupported && clickup !== null;

  const save = async (operation: () => Promise<unknown>) => {
    setSaving(true);
    setError(null);
    try {
      await operation();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="issue-trackers-settings" aria-labelledby="issue-trackers-title">
      <div className="issue-trackers-heading">
        <strong id="issue-trackers-title">Issue trackers</strong>
        <span>Fetch issues into Roamgate and turn them into agent tasks</span>
      </div>
      {connectionStatus === "connected" && !clickupSupported ? (
        <p className="configuration-scope">
          This Roamgate server does not support issue trackers. Update it to
          use ClickUp.
        </p>
      ) : null}
      <ul className="issue-trackers-list">
        <li>
          <TrackerMark kind="clickup" />
          <div className="issue-trackers-copy">
            <strong>ClickUp</strong>
            <span className="issue-trackers-status" data-tone={clickUpStatus.tone}>
              {clickUpStatus.tone !== "muted" ? (
                <span className="issue-trackers-dot" aria-hidden="true" />
              ) : null}
              {clickUpStatus.text}
            </span>
          </div>
          <div className="issue-trackers-actions">
            <button
              type="button"
              aria-disabled={!clickUpReady}
              onClick={() => {
                if (clickUpReady) onConfigureClickUp();
              }}
            >
              Configure <ChevronRight size={13} aria-hidden="true" />
            </button>
            <button
              type="button"
              role="switch"
              aria-label="Enable ClickUp"
              aria-checked={clickup?.enabled === true}
              disabled={!clickUpReady || saving}
              className={"settings-switch" + (clickup?.enabled ? " is-on" : "")}
              onClick={() =>
                clickup &&
                void save(() =>
                  updateClickUpConfig({ enabled: !clickup.enabled }),
                )
              }
            >
              <span />
            </button>
          </div>
        </li>
        {(
          [
            ["linear", "Linear"],
            ["github", "GitHub Issues"],
          ] as const
        ).map(([kind, label]) => (
          <li key={kind} data-placeholder="true">
            <TrackerMark kind={kind} />
            <div className="issue-trackers-copy">
              <strong>{label}</strong>
              <span className="issue-trackers-status" data-tone="muted">
                Not configured
              </span>
            </div>
            <div className="issue-trackers-actions">
              <button
                type="button"
                disabled
                title="Not available yet"
                aria-label={`Connect ${label} (not available yet)`}
              >
                Connect
              </button>
              <button
                type="button"
                role="switch"
                aria-label={`Enable ${label} (not available yet)`}
                aria-checked={false}
                disabled
                title="Not available yet"
                className="settings-switch"
              >
                <span />
              </button>
            </div>
          </li>
        ))}
      </ul>
      {error || clickupError ? (
        <div className="configuration-error" role="alert">
          <span>{error ?? clickupError}</span>
        </div>
      ) : null}
    </section>
  );
}
