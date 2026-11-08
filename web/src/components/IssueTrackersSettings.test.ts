import { expect, test } from "bun:test";
import type { ClickUpConfigView } from "../../../shared/clickup";
import { clickUpStatusLine } from "./IssueTrackersSettings";

test("ClickUp row status line", () => {
  const clickup: ClickUpConfigView = {
    enabled: true,
    token: { source: "env" },
    sprint: { list_id: "901", source: "settings", name: "Sprint 14" },
    auth: { state: "authenticated", account: "Ada" },
  };
  expect(clickUpStatusLine(clickup)).toEqual({
    text: "Ada · token from environment · Sprint 14",
    tone: "success",
  });
  expect(
    clickUpStatusLine({
      ...clickup,
      token: { source: "settings" },
      sprint: { list_id: null, source: null, name: null },
      auth: { state: "authenticated" },
    }),
  ).toEqual({ text: "Token set · no sprint chosen", tone: "muted" });
  expect(clickUpStatusLine({ ...clickup, auth: { state: "error" } }).text).toBe(
    "Token rejected",
  );
  expect(clickUpStatusLine(null).text).toBe("Not configured");
});
