import { createHash, randomBytes } from "node:crypto";
import type {
  AgentRunApproval,
  AgentRunFile,
  AgentRunQuestion,
} from "../../../shared/agentTasks";
import { readJsonBody } from "../http/json-body";

// The orchestrator's side of a started task. Each start issues one secret URL
// that can only read answers and push run files for that task; the bridge keeps
// a copy of the files and never touches the orchestrator's disk.

export const AGENT_RUN_PATH = "/api/agent-runs/";
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_FILES = 40;
const MAX_QUESTIONS = 100;
const ANSWER_LIMIT = 4000;
/** The saved answer to an approval. */
export const APPROVED = "approved";

export type AgentRunRecord = {
  task_id: string;
  /** SHA-256 of the URL's token; the token itself is never stored. */
  token_hash: string;
  /** Null until the orchestrator first reports. */
  event: "prompt" | "stop" | null;
  next: string | null;
  why: string | null;
  files: AgentRunFile[];
  questions: AgentRunQuestion[];
  /** Missing in records from before approvals. */
  approval?: AgentRunApproval | null;
  /** By question ID, or `APPROVED` under the approval's ID. */
  answers: Record<string, string>;
  updated_at: string;
};

export type AgentRunReport = Pick<
  AgentRunRecord,
  "next" | "why" | "files" | "questions"
> & {
  event: "prompt" | "stop";
  approval: AgentRunApproval | null;
  /** Answers that were written to the files, or no longer match a question. */
  settled: string[];
};

export function newRunToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashRunToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function string(value: unknown, field: string, max: number): string {
  if (typeof value !== "string" || !value || value.length > max)
    throw new Error(`Invalid ${field}.`);
  return value;
}

function optionalString(value: unknown, max: number): string | null {
  return typeof value === "string" && value ? value.slice(0, max) : null;
}

function list(value: unknown, field: string, max: number): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max)
    throw new Error(`Invalid ${field}.`);
  return value;
}

/** Relative file names only: they are labels here, but never let one escape. */
function runFilePath(value: unknown): string {
  const path = string(value, "file path", 200);
  if (
    !/^[\w.-]+(\/[\w.-]+)*$/.test(path) ||
    path.split("/").some((part) => part === "." || part === "..")
  )
    throw new Error("Invalid file path.");
  return path;
}

function runApproval(value: unknown): AgentRunApproval | null {
  if (value === undefined || value === null) return null;
  const approval = value as Record<string, unknown>;
  return {
    id: string(approval.id, "approval", 200),
    file: runFilePath(approval.file),
  };
}

export function parseRunReport(raw: unknown): AgentRunReport {
  const body = (raw ?? {}) as Record<string, unknown>;
  if (body.event !== "prompt" && body.event !== "stop")
    throw new Error("Invalid event.");
  return {
    event: body.event,
    next: optionalString(body.next, 64),
    why: optionalString(body.why, 2000),
    files: list(body.files, "files", MAX_FILES).map((entry) => {
      const file = (entry ?? {}) as Record<string, unknown>;
      if (typeof file.content !== "string")
        throw new Error("Invalid file content.");
      return { path: runFilePath(file.path), content: file.content };
    }),
    questions: list(body.questions, "questions", MAX_QUESTIONS).map((entry) => {
      const question = (entry ?? {}) as Record<string, unknown>;
      return {
        id: string(question.id, "question", 200),
        file: runFilePath(question.file),
        question: string(question.question, "question", 8000),
        proposed: optionalString(question.proposed, 8000),
        optional: question.optional === true,
      };
    }),
    approval: runApproval(body.approval),
    settled: list(body.settled, "settled answers", MAX_QUESTIONS).map((id) =>
      string(id, "settled answer", 200),
    ),
  };
}

/** Answers for open questions only; blank ones are left unanswered. */
export function parseReviewAnswers(
  raw: unknown,
  questions: readonly AgentRunQuestion[],
): Record<string, string> {
  const answers: Record<string, string> = {};
  const given = (raw ?? {}) as Record<string, unknown>;
  for (const { id } of questions) {
    const value = Object.hasOwn(given, id) ? given[id] : undefined;
    if (typeof value !== "string" || !value.trim()) continue;
    if (value.trim().length > ANSWER_LIMIT)
      throw new Error(`Answers are limited to ${ANSWER_LIMIT} characters.`);
    answers[id] = value.trim();
  }
  if (Object.keys(answers).length === 0)
    throw new Error("Answer at least one question.");
  return answers;
}

/**
 * Approves exactly the text the human saw: the ID they send must still be the
 * one on offer, and nothing may be changed in the same step.
 */
export function parseReviewApproval(
  id: unknown,
  answers: unknown,
  approval: AgentRunApproval | null,
): Record<string, string> {
  if (!approval || id !== approval.id)
    throw new Error(
      "This changed since you opened it. Close and open the review again.",
    );
  const given = Object.values((answers ?? {}) as Record<string, unknown>);
  if (given.some((value) => typeof value === "string" && value.trim()))
    throw new Error("Send your changes first, then approve the result.");
  return { [approval.id]: APPROVED };
}

export type AgentRunEndpoint = {
  runAnswers(token: string): unknown;
  reportRun(token: string, report: AgentRunReport): void;
};

/** Serves `/api/agent-runs/<token>`; the token is the only credential. */
export async function handleAgentRunRequest(
  req: Request,
  pathname: string,
  service: AgentRunEndpoint | null,
): Promise<Response> {
  const token = pathname.slice(AGENT_RUN_PATH.length);
  if (!service || !/^[\w-]{43}$/.test(token))
    return Response.json({ error: "unknown run" }, { status: 404 });
  const answers = service.runAnswers(token);
  if (!answers) return Response.json({ error: "unknown run" }, { status: 404 });
  const headers = { "cache-control": "no-store" };
  if (req.method === "GET") return Response.json(answers, { headers });
  if (req.method !== "POST")
    return Response.json({ error: "method not allowed" }, { status: 405 });
  try {
    service.reportRun(
      token,
      parseRunReport(await readJsonBody(req, MAX_BODY_BYTES)),
    );
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    return Response.json(
      { error: (error as Error).message },
      { status: error instanceof RangeError ? 413 : 400 },
    );
  }
}
