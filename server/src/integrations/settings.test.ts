import { describe, expect, test } from "bun:test";
import { defaultClickUpSettings } from "./clickup/settings";
import { normalizeIntegrationSettings, withIntegration } from "./settings";

describe("integration settings", () => {
  test("normalizes each tracker and drops unknown ones", () => {
    const value = normalizeIntegrationSettings({
      clickup: {
        enabled: true,
        sprint_list_id: "https://app.clickup.com/1/v/li/901",
      },
      jira: { enabled: true },
      linear: {},
    });
    expect(Object.keys(value)).toEqual(["clickup"]);
    expect(value.clickup?.sprint_list_id).toBe("901");
  });

  test("removing the last tracker drops the section", () => {
    const clickup = { ...defaultClickUpSettings(), enabled: true };
    expect(withIntegration(undefined, "clickup", clickup)).toEqual({ clickup });
    expect(withIntegration({ clickup }, "clickup", undefined)).toBeUndefined();
  });
});
