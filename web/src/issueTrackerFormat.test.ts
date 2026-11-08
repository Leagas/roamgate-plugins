import { expect, test } from "bun:test";
import { elapsedLabel, relativeAge } from "./issueTrackerFormat";

const now = Date.parse("2026-11-04T12:00:00.000Z");

test("relativeAge uses the largest whole unit", () => {
  expect(relativeAge("2026-11-04T11:59:00.000Z", now)).toBe("1 minute ago");
  expect(relativeAge("2026-10-31T12:00:00.000Z", now)).toBe("4 days ago");
  expect(relativeAge("2026-11-04T12:00:00.000Z", now)).toBe("now");
  expect(relativeAge("nope", now)).toBe("");
});

test("elapsedLabel is compact", () => {
  expect(elapsedLabel("2026-11-04T11:59:15.000Z", now)).toBe("45s");
  expect(elapsedLabel("2026-11-04T11:54:00.000Z", now)).toBe("6m");
  expect(elapsedLabel("2026-11-04T09:55:00.000Z", now)).toBe("2h 5m");
  expect(elapsedLabel("2026-11-04T10:00:00.000Z", now)).toBe("2h");
});
