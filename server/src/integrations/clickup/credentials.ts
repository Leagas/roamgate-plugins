import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  assertSafeDataPath,
  dataRoot,
  replaceDataFile,
} from "../../config/data-paths";
import { roamgateEnv } from "../../config/environment";

/**
 * A token typed in the browser. Kept apart from settings.json, in an
 * owner-only file written atomically, like the Jira OAuth tokens. A token in
 * `ROAMGATE_CLICKUP_TOKEN` is never written here.
 */
export type ClickUpCredentials = { version: 1; access_token: string };

export type ClickUpCredentialStore = {
  read(): ClickUpCredentials | null;
  write(credentials: ClickUpCredentials): void;
  remove(): void;
};

export function clickUpCredentialsPath(): string {
  return (
    roamgateEnv("CLICKUP_CREDENTIALS_PATH") ??
    join(dataRoot(), "clickup-credentials.json")
  );
}

function parseCredentials(text: string): ClickUpCredentials | null {
  try {
    const value = JSON.parse(text) as Partial<ClickUpCredentials>;
    if (value?.version === 1 && typeof value.access_token === "string")
      return { version: 1, access_token: value.access_token };
  } catch {}
  return null;
}

export function createClickUpCredentialStore(
  path = clickUpCredentialsPath(),
): ClickUpCredentialStore {
  return {
    read() {
      assertSafeDataPath(path);
      try {
        return parseCredentials(readFileSync(path, "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    write(credentials) {
      replaceDataFile(path, `${JSON.stringify(credentials)}\n`, 0o600);
    },
    remove() {
      assertSafeDataPath(path);
      rmSync(path, { force: true });
    },
  };
}

/** For tests. */
export function createMemoryClickUpCredentialStore(
  initial: ClickUpCredentials | null = null,
): ClickUpCredentialStore {
  let value = initial;
  return {
    read: () => value,
    write: (credentials) => {
      value = { ...credentials };
    },
    remove: () => {
      value = null;
    },
  };
}
