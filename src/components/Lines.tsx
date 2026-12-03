"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { subscribeLines, type LinesState } from "./lines-store";

/** Connected servers in the left rail. Dots show live, faulted, or currently in use. */
export function Lines({ initial }: { initial: string[] }) {
  const [live, setLive] = useState<LinesState>({ statuses: null, busy: null });
  useEffect(() => subscribeLines(setLive), []);

  const rows =
    live.statuses ??
    initial.map((name) => ({ name, status: "ready" as const, tools: -1, message: undefined as string | undefined }));

  return (
    <section className="lines" aria-label="Connected servers">
      <h2>Connected</h2>
      {rows.length === 0 ? (
        <p className="empty">
          Nothing yet. <Link href="/connections">Connect a server</Link>
        </p>
      ) : (
        <ul>
          {rows.map((row) => {
            const jack = live.busy === row.name ? "busy" : row.status === "ready" ? "live" : "fault";
            const note =
              row.status === "needs_reconnect" ? "reconnect" : row.status === "error" ? "unreachable" : row.tools >= 0 ? `${row.tools} tools` : "";
            return (
              <li key={row.name} title={row.message}>
                <span className={`jack ${jack}`} aria-hidden="true" />
                <span>{row.name}</span>
                <span className="count">{note}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
