import { Check, ChevronRight, TriangleAlert } from "lucide-react";
import { useState } from "react";
import {
  CLICKUP_SPRINT_ENV,
  CLICKUP_TOKEN_ENV,
  normalizeClickUpListId,
  type ClickUpConfigUpdate,
  type ClickUpConfigView,
} from "../../../shared/clickup";
import {
  callClickUp,
  updateClickUpConfig,
  useIssueTrackers,
} from "../issueTrackers";
import { relativeAge } from "../issueTrackerFormat";
import { TrackerMark } from "./IssueTrackersSettings";
import { ConfirmDialog } from "./ModalDialogs";
import "./ClickUpSettingsPage.css";

/** Configuration › Integrations › ClickUp. */
export function ClickUpSettingsPage({ onBack }: { onBack: () => void }) {
  const { clickup } = useIssueTrackers();
  const [token, setToken] = useState("");
  const [sprint, setSprint] = useState<string | null>(null);
  const [sprintError, setSprintError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<
    null | "save" | "test" | "remove" | "toggle" | "clear"
  >(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  if (!clickup)
    return <p className="configuration-scope">Loading ClickUp settings...</p>;

  const tokenFromEnv = clickup.token.source === "env";
  const sprintFromEnv = clickup.sprint.source === "env";
  const sprintDraft =
    sprint ?? (sprintFromEnv ? "" : (clickup.sprint.list_id ?? ""));

  const run = async (
    kind: NonNullable<typeof busy>,
    operation: () => Promise<unknown>,
  ) => {
    setBusy(kind);
    setError(null);
    try {
      await operation();
      return true;
    } catch (cause) {
      setError((cause as Error).message);
      return false;
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    const update: ClickUpConfigUpdate = {};
    if (!sprintFromEnv && sprint !== null) {
      if (sprint.trim() && !normalizeClickUpListId(sprint)) {
        setSprintError(
          "Enter a sprint list ID, or paste the sprint's ClickUp URL.",
        );
        return;
      }
      update.sprint = sprint.trim() || null;
    }
    if (!tokenFromEnv && token.trim()) update.token = token.trim();
    setSprintError(null);
    const saved = await run("save", async () => {
      let view: ClickUpConfigView = clickup;
      if (Object.keys(update).length) view = await updateClickUpConfig(update);
      // Check the token straight away so problems show on this page.
      if (view.token.source) {
        const tested = await callClickUp<ClickUpConfigView>("test");
        if (tested.auth.state === "error")
          throw new Error(tested.auth.error ?? "ClickUp rejected the token.");
      }
    });
    if (saved) {
      setToken("");
      setSprint(null);
      onBack();
    }
  };

  const sprintLabel = clickup.sprint.name
    ? `${clickup.sprint.name} (${clickup.sprint.list_id})`
    : clickup.sprint.list_id;

  return (
    <div className="clickup-settings">
      <div className="clickup-settings-breadcrumb">
        <button type="button" className="clickup-settings-crumb" onClick={onBack}>
          Integrations
        </button>
        <ChevronRight size={14} aria-hidden="true" />
        <TrackerMark kind="clickup" />
        <strong>ClickUp</strong>
        <button
          type="button"
          role="switch"
          aria-label="Enable ClickUp"
          aria-checked={clickup.enabled}
          disabled={busy !== null}
          className={"settings-switch" + (clickup.enabled ? " is-on" : "")}
          onClick={() =>
            void run("toggle", () =>
              updateClickUpConfig({ enabled: !clickup.enabled }),
            )
          }
        >
          <span />
        </button>
      </div>

      <div className="clickup-settings-connection" data-state={clickup.auth.state}>
        <div className="clickup-settings-connection-copy" role="status">
          {clickup.auth.state === "authenticated" ? (
            <>
              <Check size={14} aria-hidden="true" />
              <strong>Token set</strong>
              <span>
                {clickup.auth.account ? ` · ${clickup.auth.account}` : ""}
                {clickup.auth.checked_at
                  ? ` · checked ${relativeAge(clickup.auth.checked_at)}`
                  : " · not checked yet"}
              </span>
            </>
          ) : clickup.auth.state === "error" ? (
            <>
              <TriangleAlert size={14} aria-hidden="true" />
              <strong>Token rejected</strong>
              <span>
                {clickup.auth.error ? ` · ${clickup.auth.error}` : ""}
              </span>
            </>
          ) : (
            <span>
              Not connected. Add an access token below, or set{" "}
              <code>{CLICKUP_TOKEN_ENV}</code> on the server.
            </span>
          )}
        </div>
        <div className="clickup-settings-connection-actions">
          {clickup.auth.state !== "not_configured" ? (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run("test", () => callClickUp("test"))}
            >
              {busy === "test" ? "Testing..." : "Test connection"}
            </button>
          ) : null}
        </div>
      </div>

      <div className="clickup-settings-grid">
        <div className="clickup-settings-field clickup-settings-field-wide">
          <span id="clickup-token-label">Access token</span>
          <input
            aria-labelledby="clickup-token-label"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={tokenFromEnv ? "" : token}
            disabled={tokenFromEnv}
            placeholder={
              tokenFromEnv
                ? `Set by ${CLICKUP_TOKEN_ENV}`
                : clickup.token.source === "settings"
                  ? "Saved. Enter a new token to replace it"
                  : "pk_..."
            }
            onChange={(event) => setToken(event.target.value)}
          />
          <small>
            {tokenFromEnv ? (
              <>
                The server's <code>{CLICKUP_TOKEN_ENV}</code> is in use. Change
                or unset it on the server to use a different token.
              </>
            ) : (
              <>
                Create a personal token in ClickUp under Settings › Apps. It is
                stored on the Roamgate server only, in an owner-only file, and
                is never sent back to the browser.{" "}
                <code>{CLICKUP_TOKEN_ENV}</code> on the server overrides it.
              </>
            )}
          </small>
          {clickup.token.source === "settings" ? (
            <button
              type="button"
              className="clickup-settings-danger-link clickup-clear-token"
              disabled={busy !== null}
              onClick={() =>
                void run("clear", () => updateClickUpConfig({ token: null }))
              }
            >
              Clear saved token
            </button>
          ) : null}
        </div>
        <label className="clickup-settings-field clickup-settings-field-wide">
          <span>Sprint</span>
          <input
            value={sprintFromEnv ? (sprintLabel ?? "") : sprintDraft}
            disabled={sprintFromEnv}
            spellCheck={false}
            placeholder="Sprint list ID or https://app.clickup.com/.../v/li/..."
            aria-invalid={sprintError ? true : undefined}
            aria-describedby={sprintError ? "clickup-sprint-error" : undefined}
            onChange={(event) => {
              setSprint(event.target.value);
              setSprintError(null);
            }}
          />
          {sprintError ? (
            <small
              id="clickup-sprint-error"
              className="clickup-settings-field-error"
              role="alert"
            >
              {sprintError}
            </small>
          ) : null}
          <small>
            {sprintFromEnv ? (
              clickup.sprint.list_id ? (
                <>
                  Set by <code>{CLICKUP_SPRINT_ENV}</code> on the server.
                </>
              ) : (
                <>
                  <code>{CLICKUP_SPRINT_ENV}</code> on the server is not a list
                  ID or list URL.
                </>
              )
            ) : (
              <>
                Each ClickUp sprint is a list. Open it in ClickUp and paste its
                URL, or its list ID.
                {clickup.sprint.name ? ` Current: ${clickup.sprint.name}.` : ""}{" "}
                <code>{CLICKUP_SPRINT_ENV}</code> on the server overrides it.
              </>
            )}
          </small>
        </label>
      </div>

      {error ? (
        <div className="configuration-error" role="alert">
          <span>{error}</span>
        </div>
      ) : null}

      <div className="modal-actions clickup-settings-actions">
        <button
          type="button"
          className="clickup-settings-danger-link"
          disabled={busy !== null}
          onClick={() => setConfirmRemove(true)}
        >
          Remove configuration
        </button>
        <span className="clickup-settings-spacer" />
        <button type="button" onClick={onBack}>
          Back
        </button>
        <button
          type="button"
          className="clickup-settings-primary"
          disabled={busy !== null}
          onClick={() => void save()}
        >
          {busy === "save" ? "Saving..." : "Save"}
        </button>
      </div>
      <ConfirmDialog
        open={confirmRemove}
        title="Remove ClickUp configuration?"
        message="This deletes the saved ClickUp token and sprint. Values set in the server's environment are not changed. Tasks are kept."
        confirmLabel="Remove"
        danger
        onClose={() => setConfirmRemove(false)}
        onConfirm={() => {
          setConfirmRemove(false);
          void run("remove", async () => {
            await callClickUp<ClickUpConfigView>("config.remove");
            setToken("");
            setSprint(null);
            onBack();
          });
        }}
      />
    </div>
  );
}
