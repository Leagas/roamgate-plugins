import {
  normalizeClickUpSettings,
  type ClickUpSettings,
} from "./clickup/settings";

/** Issue tracker settings under `integrations` in settings.json. */
export type GuiIntegrationSettings = {
  clickup?: ClickUpSettings;
};

export function normalizeIntegrationSettings(
  raw: unknown,
): GuiIntegrationSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const value = raw as { clickup?: unknown };
  const clickup = normalizeClickUpSettings(value.clickup);
  return clickup ? { clickup } : {};
}

export function hasIntegrationSettings(
  integrations: GuiIntegrationSettings | undefined,
): boolean {
  return !!integrations && Object.values(integrations).some(Boolean);
}

/**
 * Replaces one tracker's settings and keeps the others; `undefined` removes
 * that tracker, and the whole section once none is left.
 */
export function withIntegration<K extends keyof GuiIntegrationSettings>(
  integrations: GuiIntegrationSettings | undefined,
  key: K,
  value: GuiIntegrationSettings[K],
): GuiIntegrationSettings | undefined {
  const next: GuiIntegrationSettings = { ...integrations };
  if (value) next[key] = value;
  else delete next[key];
  return hasIntegrationSettings(next) ? next : undefined;
}
