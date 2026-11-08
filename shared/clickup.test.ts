import { describe, expect, test } from "bun:test";
import {
  clickUpTaskDone,
  clickUpTaskRef,
  initialsFor,
  isClickUpAuthError,
  normalizeClickUpListId,
} from "./clickup";

describe("normalizeClickUpListId", () => {
  test("accepts a bare list ID", () => {
    expect(normalizeClickUpListId(" 901234567890 ")).toBe("901234567890");
    expect(normalizeClickUpListId("abc123")).toBe("abc123");
  });

  test("extracts the list from ClickUp URLs", () => {
    expect(
      normalizeClickUpListId(
        "https://app.clickup.com/9012345/v/li/901234567890",
      ),
    ).toBe("901234567890");
    expect(
      normalizeClickUpListId(
        "https://app.clickup.com/9012345/v/l/6-901234567890-1",
      ),
    ).toBe("901234567890");
  });

  test("rejects anything else", () => {
    for (const value of [
      "",
      "   ",
      "90 12",
      "../901",
      "http://app.clickup.com/1/v/li/901",
      "https://clickup.com.evil.example/1/v/li/901",
      "https://app.clickup.com/1/v/f/901",
      42,
      null,
    ])
      expect(normalizeClickUpListId(value)).toBeNull();
  });
});

test("task helpers", () => {
  expect(clickUpTaskRef({ id: "86abc", custom_id: null })).toBe("#86abc");
  expect(clickUpTaskRef({ id: "86abc", custom_id: "DEV-12" })).toBe("DEV-12");
  expect(clickUpTaskDone({ status_type: "closed" })).toBe(true);
  expect(clickUpTaskDone({ status_type: "done" })).toBe(true);
  expect(clickUpTaskDone({ status_type: "custom" })).toBe(false);
  expect(isClickUpAuthError("ClickUp sign-in required: nope")).toBe(true);
  expect(isClickUpAuthError("Something else")).toBe(false);
});

test("initialsFor uses the first and last names", () => {
  expect(initialsFor("Ada King Lovelace")).toBe("AL");
  expect(initialsFor("Cher")).toBe("C");
  expect(initialsFor("  ")).toBe("");
});
