import { expect, test } from "bun:test";
import type { ClickUpConfigView } from "../../shared/clickup";
import { clickUpPanelAvailable, issuePanelsVisible } from "./issueTrackers";

const clickup: ClickUpConfigView = {
  enabled: true,
  token: { source: "settings" },
  sprint: { list_id: "901", source: "settings", name: "Sprint 12" },
  auth: { state: "authenticated", account: "Ada" },
};

test("Tasks UI is hidden unless a tracker is enabled (AC63)", () => {
  expect(issuePanelsVisible(clickup)).toBe(true);
  expect(issuePanelsVisible({ ...clickup, enabled: false })).toBe(false);
  expect(issuePanelsVisible(null)).toBe(false);
});

test("the ClickUp panel needs a working token and a sprint", () => {
  expect(clickUpPanelAvailable(clickup)).toBe(true);
  expect(
    clickUpPanelAvailable({ ...clickup, auth: { state: "error" } }),
  ).toBe(false);
  expect(
    clickUpPanelAvailable({
      ...clickup,
      sprint: { list_id: null, source: null, name: null },
    }),
  ).toBe(false);
  expect(clickUpPanelAvailable({ ...clickup, enabled: false })).toBe(false);
  expect(clickUpPanelAvailable(null)).toBe(false);
});
