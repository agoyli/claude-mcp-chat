import { listAudit } from "@/lib/audit";
import { getAuth, jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Spreadsheet apps run cells that start with = + - @ as formulas; neutralize them. */
function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** CSV export of the activity log. Admins get the organization; everyone else gets their own. */
export async function GET(request: Request) {
  const auth = await getAuth();
  if (!auth) return jsonError(401, "Sign in to continue.");

  const params = new URL(request.url).searchParams;
  const everyone = auth.isAdmin && params.get("scope") === "org";
  const rows = await listAudit({
    tenant: auth.tenant,
    userId: everyone ? undefined : auth.userId,
    event: params.get("event") || undefined,
    search: params.get("q") || undefined,
    limit: 5000,
  });

  const header = ["time", "user", "event", "status", "server", "server_url", "tool", "duration_ms", "request_id", "input", "result", "detail"];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.ts.toISOString(),
        row.user_email,
        row.event,
        row.status,
        row.server_name,
        row.server_url,
        row.tool_name,
        row.duration_ms,
        row.request_id,
        row.input,
        row.result,
        row.detail,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return new Response(lines.join("\r\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="activity-${auth.tenant}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
