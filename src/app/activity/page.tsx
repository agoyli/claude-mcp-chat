import Link from "next/link";
import { Shell } from "@/components/Shell";
import { listAudit, type AuditRow } from "@/lib/audit";
import { requireAuth } from "@/lib/session";

export const dynamic = "force-dynamic";

const PAGE = 50;

const labels: Record<string, string> = {
  login: "Signed in",
  logout: "Signed out",
  server_added: "Added server",
  server_removed: "Removed server",
  server_connected: "Connected server",
  server_disconnected: "Disconnected server",
  tool_call: "Tool call",
};

function when(ts: Date): string {
  return ts.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function Details({ row }: { row: AuditRow }) {
  const hasInput = row.input !== null && row.input !== undefined;
  if (!hasInput && !row.result && !row.detail) return null;
  return (
    <details>
      <summary>Details</summary>
      {hasInput ? <pre>{JSON.stringify(row.input, null, 2)}</pre> : null}
      {row.result ? <pre>{row.result}</pre> : null}
      {row.detail ? <pre>{row.detail}</pre> : null}
    </details>
  );
}

export default async function ActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ scope?: string; event?: string; q?: string; before?: string }>;
}) {
  const auth = await requireAuth();
  const params = await searchParams;
  const orgWide = auth.isAdmin && params.scope !== "me";
  const event = params.event && labels[params.event] ? params.event : "";
  const q = (params.q ?? "").slice(0, 100);

  const rows = await listAudit({
    tenant: auth.tenant,
    userId: orgWide ? undefined : auth.userId,
    event: event || undefined,
    search: q || undefined,
    before: params.before,
    limit: PAGE + 1,
  });
  const page = rows.slice(0, PAGE);
  const hasMore = rows.length > PAGE;

  const query = new URLSearchParams();
  if (auth.isAdmin) query.set("scope", orgWide ? "org" : "me");
  if (event) query.set("event", event);
  if (q) query.set("q", q);
  const older = new URLSearchParams(query);
  if (page.length) older.set("before", page[page.length - 1].id);

  return (
    <Shell auth={auth} current="/activity">
      <div className="page">
        <h1>Activity</h1>
        <p className="lede">
          {auth.isAdmin
            ? `A record of sign-ins, connections and every tool Claude ran for people at ${auth.tenantConfig.name}.`
            : "A record of your sign-ins, connections and every tool Claude ran for you."}
        </p>

        <form className="filters" method="get">
          {auth.isAdmin ? (
            <div className="field">
              <label htmlFor="scope">Whose</label>
              <select className="input" id="scope" name="scope" defaultValue={orgWide ? "org" : "me"}>
                <option value="org">Everyone</option>
                <option value="me">Only me</option>
              </select>
            </div>
          ) : null}
          <div className="field">
            <label htmlFor="event">Event</label>
            <select className="input" id="event" name="event" defaultValue={event}>
              <option value="">All events</option>
              {Object.entries(labels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </div>
          <div className="field grow">
            <label htmlFor="q">Search</label>
            <input className="input" id="q" name="q" defaultValue={q} placeholder="Person, server or tool" />
          </div>
          <button className="btn" type="submit">
            Apply
          </button>
          <a className="btn" href={`/api/audit?${query}`}>
            Download CSV
          </a>
        </form>

        <div className="log-wrap">
          <table className="log">
            <thead>
              <tr>
                <th>Time</th>
                {orgWide ? <th>Person</th> : null}
                <th>Event</th>
                <th>Server and tool</th>
                <th>Result</th>
                <th className="num">Took</th>
              </tr>
            </thead>
            <tbody>
              {page.length === 0 ? (
                <tr>
                  <td colSpan={orgWide ? 6 : 5}>Nothing recorded for these filters.</td>
                </tr>
              ) : (
                page.map((row) => (
                  <tr key={row.id}>
                    <td className="when">{when(row.ts)}</td>
                    {orgWide ? <td>{row.user_email ?? "Unknown"}</td> : null}
                    <td>{labels[row.event] ?? row.event}</td>
                    <td>
                      {row.server_name ?? ""}
                      {row.tool_name ? (
                        <>
                          {" "}
                          <span className="tool">{row.tool_name}</span>
                        </>
                      ) : null}
                      <Details row={row} />
                    </td>
                    <td>
                      <span className={`status ${row.status}`}>
                        <span className={`jack ${row.status === "ok" ? "live" : "fault"}`} aria-hidden="true" />
                        {row.status === "ok" ? "Succeeded" : "Failed"}
                      </span>
                    </td>
                    <td className="num">{row.duration_ms !== null ? `${row.duration_ms} ms` : ""}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="pager">
          <span>{params.before ? <Link href={`/activity?${query}`}>Back to newest</Link> : null}</span>
          <span>{hasMore ? <Link href={`/activity?${older}`}>Older entries</Link> : null}</span>
        </div>
      </div>
    </Shell>
  );
}
