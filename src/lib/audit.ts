import { query } from "./db";
import { env } from "./env";

export type AuditEvent =
  | "login"
  | "logout"
  | "server_added"
  | "server_removed"
  | "server_connected"
  | "server_disconnected"
  | "tool_call";

export interface AuditEntry {
  tenant: string;
  userId?: string | null;
  userEmail?: string | null;
  event: AuditEvent;
  status: "ok" | "error";
  serverName?: string;
  serverUrl?: string;
  toolName?: string;
  durationMs?: number;
  requestId?: string;
  input?: unknown;
  result?: string;
  detail?: string;
}

const MAX_INPUT_CHARS = 8_000;
const MAX_RESULT_CHARS = 2_000;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… [${text.length - max} more characters]` : text;
}

/**
 * Records an event. Never throws: a logging failure must not break the user's
 * request, but it is written to stderr so it can be alerted on.
 */
export async function audit(entry: AuditEntry): Promise<void> {
  try {
    let input: string | null = null;
    let result: string | null = null;
    if (env.auditPayloads) {
      if (entry.input !== undefined) {
        const serialized = JSON.stringify(entry.input);
        input =
          serialized.length > MAX_INPUT_CHARS
            ? JSON.stringify({ truncated: true, preview: serialized.slice(0, MAX_INPUT_CHARS) })
            : serialized;
      }
      if (entry.result !== undefined) result = clip(entry.result, MAX_RESULT_CHARS);
    }
    await query(
      `INSERT INTO audit_log
         (tenant, user_id, user_email, event, status, server_name, server_url, tool_name,
          duration_ms, request_id, input, result, detail)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        entry.tenant,
        entry.userId ?? null,
        entry.userEmail ?? null,
        entry.event,
        entry.status,
        entry.serverName ?? null,
        entry.serverUrl ?? null,
        entry.toolName ?? null,
        entry.durationMs ?? null,
        entry.requestId ?? null,
        input,
        result,
        entry.detail ? clip(entry.detail, MAX_RESULT_CHARS) : null,
      ],
    );
  } catch (error) {
    console.error("[audit] failed to write entry", entry.event, error);
  }
}

export interface AuditRow {
  id: string;
  ts: Date;
  user_email: string | null;
  event: AuditEvent;
  status: "ok" | "error";
  server_name: string | null;
  server_url: string | null;
  tool_name: string | null;
  duration_ms: number | null;
  request_id: string | null;
  input: unknown;
  result: string | null;
  detail: string | null;
}

export interface AuditFilter {
  tenant: string;
  /** When set, only this user's entries. */
  userId?: string;
  event?: string;
  search?: string;
  /** Return entries with id lower than this (pagination cursor). */
  before?: string;
  limit?: number;
}

export async function listAudit(filter: AuditFilter): Promise<AuditRow[]> {
  const where = ["tenant = $1"];
  const params: unknown[] = [filter.tenant];
  if (filter.userId) {
    params.push(filter.userId);
    where.push(`user_id = $${params.length}`);
  }
  if (filter.event) {
    params.push(filter.event);
    where.push(`event = $${params.length}`);
  }
  if (filter.search) {
    params.push(`%${filter.search.replace(/[\\%_]/g, "\\$&")}%`);
    const p = `$${params.length}`;
    where.push(`(user_email ILIKE ${p} OR tool_name ILIKE ${p} OR server_name ILIKE ${p})`);
  }
  if (filter.before && /^\d+$/.test(filter.before)) {
    params.push(filter.before);
    where.push(`id < $${params.length}`);
  }
  params.push(Math.min(Math.max(filter.limit ?? 50, 1), 5000));
  return query<AuditRow>(
    `SELECT id::text, ts, user_email, event, status, server_name, server_url, tool_name,
            duration_ms, request_id, input, result, detail
       FROM audit_log
      WHERE ${where.join(" AND ")}
      ORDER BY audit_log.id DESC
      LIMIT $${params.length}`,
    params,
  );
}
