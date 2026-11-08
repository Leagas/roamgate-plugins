import { createHash } from "node:crypto";
import {
  normalizeClickUpListId,
  type ClickUpConfigView,
  type ClickUpValueSource,
} from "../../../../shared/clickup";

/**
 * Non-secret ClickUp settings kept under `integrations.clickup` in
 * settings.json. A token entered in the browser lives in the credential file
 * (./credentials.ts), never here.
 */
export type ClickUpSettings = {
  enabled: boolean;
  /** Sprint list chosen in the browser; `ROAMGATE_CLICKUP_SPRINT` wins. */
  sprint_list_id?: string;
  /** Name of the list `sprint_name_list_id` names, cached for display. */
  sprint_name?: string;
  sprint_name_list_id?: string;
  /**
   * Fingerprint of the token the auth fields describe, so a new token (for
   * example a changed environment variable) never inherits an old result.
   */
  auth_fingerprint?: string;
  auth_checked_at?: string;
  auth_account?: string;
  auth_user_id?: string;
  auth_error?: string;
};

export function defaultClickUpSettings(): ClickUpSettings {
  return { enabled: false };
}

function optionalString(value: unknown, max = 512): string | undefined {
  return typeof value === "string" && value.trim() && value.length <= max
    ? value.trim()
    : undefined;
}

export function normalizeClickUpSettings(
  raw: unknown,
): ClickUpSettings | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  return {
    enabled: obj.enabled === true,
    sprint_list_id: normalizeClickUpListId(obj.sprint_list_id) ?? undefined,
    sprint_name: optionalString(obj.sprint_name, 256),
    sprint_name_list_id:
      normalizeClickUpListId(obj.sprint_name_list_id) ?? undefined,
    auth_fingerprint: optionalString(obj.auth_fingerprint, 64),
    auth_checked_at: optionalString(obj.auth_checked_at, 64),
    auth_account: optionalString(obj.auth_account, 256),
    auth_user_id: optionalString(obj.auth_user_id, 64),
    auth_error: optionalString(obj.auth_error, 1024),
  };
}

/** Short, non-reversible identity for a token; never the token itself. */
export function tokenFingerprint(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 16);
}

const TOKEN_MAX_LENGTH = 512;

/** Validates a token typed in the browser; throws a user-facing message. */
export function validateClickUpToken(value: unknown): string {
  const token = typeof value === "string" ? value.trim() : "";
  if (
    !token ||
    token.length > TOKEN_MAX_LENGTH ||
    /[\s\u0000-\u001f]/.test(token)
  )
    throw new Error(
      "Enter a ClickUp access token, such as a personal token starting with pk_.",
    );
  return token;
}

/** Drops results recorded for another token or another sprint. */
export function withoutAuthResult(settings: ClickUpSettings): ClickUpSettings {
  return {
    ...settings,
    auth_fingerprint: undefined,
    auth_checked_at: undefined,
    auth_account: undefined,
    auth_user_id: undefined,
    auth_error: undefined,
  };
}

export type ClickUpResolved = {
  token: string | null;
  tokenSource: ClickUpValueSource;
  listId: string | null;
  sprintSource: ClickUpValueSource;
};

/** The browser's view: never includes the token. */
export function clickUpConfigView(
  settings: ClickUpSettings | undefined,
  resolved: ClickUpResolved,
): ClickUpConfigView {
  const value = settings ?? defaultClickUpSettings();
  const current =
    !!resolved.token &&
    value.auth_fingerprint === tokenFingerprint(resolved.token);
  const error = current ? value.auth_error : undefined;
  const state = !resolved.token
    ? "not_configured"
    : error
      ? "error"
      : "authenticated";
  const named =
    !!resolved.listId && resolved.listId === value.sprint_name_list_id;
  return {
    enabled: value.enabled,
    token: { source: resolved.tokenSource },
    sprint: {
      list_id: resolved.listId,
      source: resolved.sprintSource,
      name: named ? (value.sprint_name ?? null) : null,
    },
    auth: {
      state,
      ...(current && value.auth_checked_at
        ? { checked_at: value.auth_checked_at }
        : {}),
      ...(current && value.auth_account ? { account: value.auth_account } : {}),
      ...(current && value.auth_user_id ? { user_id: value.auth_user_id } : {}),
      ...(error ? { error } : {}),
    },
  };
}
