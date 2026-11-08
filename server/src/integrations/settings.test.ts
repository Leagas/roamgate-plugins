import { describe, expect, test } from "bun:test";
import { defaultClickUpSettings } from "./clickup/settings";
import { defaultJiraSettings } from "./jira/settings";
import { normalizeIntegrationSettings, withIntegration } from "./settings";

describe("integration settings", () => {
  test("normalizes each tracker and drops unknown ones", () => {
    const value = normalizeIntegrationSettings({
      clickup: {
        enabled: true,
        sprint_list_id: "https://app.clickup.com/1/v/li/901",
      },
      linear: {},
    });
    expect(Object.keys(value)).toEqual(["clickup"]);
    expect(value.clickup?.sprint_list_id).toBe("901");
  });

  test("updating one tracker keeps the others", () => {
    const jira = defaultJiraSettings();
    const clickup = { ...defaultClickUpSettings(), enabled: true };
    const both = withIntegration({ jira }, "clickup", clickup);
    expect(both).toEqual({ jira, clickup });
    expect(withIntegration(both, "jira", undefined)).toEqual({ clickup });
    expect(withIntegration({ clickup }, "clickup", undefined)).toBeUndefined();
  });
});
