import { expect, test } from "bun:test";
import {
  ISSUE_DOCK_STORAGE_KEY,
  clampIssueDockSize,
  issueDockSize,
  readIssueDock,
  withIssueDockSize,
  writeIssueDock,
} from "./issueDock";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = { ...initial };
  return {
    values,
    getItem: (key: string) => values[key] ?? null,
    setItem: (key: string, value: string) => {
      values[key] = value;
    },
  };
}

test("defaults to a right dock (AC29)", () => {
  const value = readIssueDock(memoryStorage());
  expect(value.dock).toBe("right");
  expect(issueDockSize(value)).toBe(value.rightSize);
});

test("the dock and a size per dock survive a reload (AC29)", () => {
  const storage = memoryStorage();
  const right = withIssueDockSize(readIssueDock(storage), 610);
  const bottom = withIssueDockSize({ ...right, dock: "bottom" }, 280);
  writeIssueDock(storage, bottom);
  const reread = readIssueDock(storage);
  expect(reread).toEqual({ dock: "bottom", rightSize: 610, bottomSize: 280 });
  expect(issueDockSize({ ...reread, dock: "right" })).toBe(610);
});

test("corrupt or invalid preferences fall back to defaults", () => {
  expect(readIssueDock(memoryStorage({ [ISSUE_DOCK_STORAGE_KEY]: "{" })).dock).toBe(
    "right",
  );
  const value = readIssueDock(
    memoryStorage({
      [ISSUE_DOCK_STORAGE_KEY]: JSON.stringify({ dock: "left", rightSize: -4 }),
    }),
  );
  expect(value.dock).toBe("right");
  expect(value.rightSize).toBeGreaterThan(0);
});

test("resizing keeps the panel and the terminal above their minimums", () => {
  expect(clampIssueDockSize("right", 100, 1600, 900)).toBe(360);
  expect(clampIssueDockSize("right", 5000, 1600, 900)).toBe(1600 - 480 - 7);
  expect(clampIssueDockSize("bottom", 50, 1600, 900)).toBe(220);
  expect(clampIssueDockSize("bottom", 5000, 1600, 900)).toBe(900 - 240 - 7);
});
