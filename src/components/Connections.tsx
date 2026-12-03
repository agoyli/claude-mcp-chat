"use client";

import { useCallback, useEffect, useState } from "react";

interface ServerView {
  id: string;
  name: string;
  url: string;
  shared: boolean;
  connected: boolean;
}

type Flash = { good?: string; bad?: string };

async function call(path: string, method: string, body?: unknown) {
  const response = await fetch(path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 401) {
    window.location.href = "/login";
    throw new Error("Your session has ended.");
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(json.error || "The request failed. Try again.");
  return json;
}

export function Connections({ flash: initialFlash, orgName }: { flash?: Flash; orgName: string }) {
  const [servers, setServers] = useState<ServerView[] | null>(null);
  const [canAdd, setCanAdd] = useState(false);
  const [flash, setFlash] = useState<Flash | undefined>(initialFlash);
  const [pending, setPending] = useState<string | null>(null);
  const [form, setForm] = useState({ url: "", name: "", clientId: "", clientSecret: "", scope: "" });

  const load = useCallback(async () => {
    const data = await call("/api/mcp/servers", "GET");
    setServers(data.servers);
    setCanAdd(data.canAdd);
  }, []);

  useEffect(() => {
    load().catch((error) => setFlash({ bad: error.message }));
    // Drop ?connected= / ?error= so a refresh does not repeat the message.
    window.history.replaceState(null, "", "/connections");
  }, [load]);

  async function connect(server: Pick<ServerView, "id" | "name">) {
    setPending(server.id);
    setFlash(undefined);
    try {
      const result = await call(`/api/mcp/servers/${server.id}/connect`, "POST");
      if (result.status === "authorize") {
        window.location.href = result.url; // the app's own approval page; it sends the user back here
        return;
      }
      setFlash({ good: `${server.name} is connected with ${result.tools} tools.` });
      await load();
    } catch (error) {
      setFlash({ bad: (error as Error).message });
    }
    setPending(null);
  }

  async function act(server: ServerView, action: "disconnect" | "remove") {
    setPending(server.id);
    setFlash(undefined);
    try {
      if (action === "disconnect") {
        await call(`/api/mcp/servers/${server.id}/disconnect`, "POST");
        setFlash({ good: `${server.name} is disconnected. Its stored access has been deleted.` });
      } else {
        await call(`/api/mcp/servers/${server.id}`, "DELETE");
        setFlash({ good: `${server.name} is removed.` });
      }
      await load();
    } catch (error) {
      setFlash({ bad: (error as Error).message });
    }
    setPending(null);
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setPending("new");
    setFlash(undefined);
    try {
      const { server } = await call("/api/mcp/servers", "POST", form);
      setForm({ url: "", name: "", clientId: "", clientSecret: "", scope: "" });
      await load();
      await connect(server);
    } catch (error) {
      setFlash({ bad: (error as Error).message });
      setPending(null);
    }
  }

  const row = (server: ServerView) => (
    <li key={server.id}>
      <div className="meta">
        <strong>{server.name}</strong>
        <span>{server.url}</span>
      </div>
      <span className="state">
        <span className={`jack ${server.connected ? "live" : ""}`} aria-hidden="true" />
        {server.connected ? "Connected" : "Not connected"}
      </span>
      <div className="actions">
        {server.connected ? (
          <button className="btn" disabled={pending !== null} onClick={() => act(server, "disconnect")}>
            Disconnect
          </button>
        ) : (
          <button className="btn primary" disabled={pending !== null} onClick={() => connect(server)}>
            {pending === server.id ? "Connecting" : "Connect"}
          </button>
        )}
        {!server.shared ? (
          <button className="btn quiet danger" disabled={pending !== null} onClick={() => act(server, "remove")}>
            Remove
          </button>
        ) : null}
      </div>
    </li>
  );

  const shared = servers?.filter((s) => s.shared) ?? [];
  const own = servers?.filter((s) => !s.shared) ?? [];

  return (
    <div className="stack">
      {flash?.good ? <div className="notice good" role="status">{flash.good}</div> : null}
      {flash?.bad ? <div className="notice bad" role="alert">{flash.bad}</div> : null}

      {shared.length > 0 ? (
        <section>
          <h2 className="section-title" style={{ marginTop: 8 }}>Provided by {orgName}</h2>
          <ul className="server-list">{shared.map(row)}</ul>
        </section>
      ) : null}

      <section>
        <h2 className="section-title" style={{ marginTop: shared.length ? 20 : 8 }}>Added by you</h2>
        <ul className="server-list">
          {servers === null ? (
            <li className="none">Loading</li>
          ) : own.length === 0 ? (
            <li className="none">
              {canAdd ? "No servers yet. Add one below with its MCP address." : "You have not added any servers."}
            </li>
          ) : (
            own.map(row)
          )}
        </ul>
      </section>

      {canAdd ? (
        <section>
          <h2 className="section-title" style={{ marginTop: 20 }}>Add a server</h2>
          <form className="add-form" onSubmit={add}>
            <div className="row">
              <div className="field">
                <label htmlFor="srv-url">Server address</label>
                <input
                  id="srv-url"
                  className="input"
                  type="url"
                  required
                  placeholder="https://mcp.example.com/mcp"
                  value={form.url}
                  onChange={(e) => setForm({ ...form, url: e.target.value })}
                />
                <span className="hint">The MCP endpoint of the app, from its documentation or settings.</span>
              </div>
              <div className="field">
                <label htmlFor="srv-name">Name</label>
                <input
                  id="srv-name"
                  className="input"
                  maxLength={60}
                  placeholder="Optional"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </div>
            </div>
            <details>
              <summary>This server gave me a client ID</summary>
              <div className="row">
                <div className="field">
                  <label htmlFor="srv-cid">Client ID</label>
                  <input id="srv-cid" className="input" autoComplete="off" value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="srv-sec">Client secret</label>
                  <input id="srv-sec" className="input" type="password" autoComplete="off" value={form.clientSecret} onChange={(e) => setForm({ ...form, clientSecret: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="srv-scope">Scopes</label>
                  <input id="srv-scope" className="input" placeholder="Optional" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} />
                </div>
              </div>
            </details>
            <div>
              <button className="btn primary" type="submit" disabled={pending !== null}>
                {pending === "new" ? "Adding" : "Add and connect"}
              </button>
            </div>
          </form>
        </section>
      ) : null}
    </div>
  );
}
