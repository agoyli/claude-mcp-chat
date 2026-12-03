# Switchboard

A multi-tenant chat app where each customer organization signs in with its own
single sign-on, connects any MCP server by URL, and chats with Claude, which
can then call that server's tools as the signed-in user.

- **Claude**: Anthropic API, streaming, with a tool-calling loop.
- **SSO**: generic OpenID Connect, one provider per customer organization.
- **MCP**: any remote server (Streamable HTTP, with HTTP+SSE fallback). Each
  user connects each server once through the standard MCP OAuth flow
  (metadata discovery, dynamic client registration, PKCE, token refresh).
- **Activity log**: every sign-in, connection change and tool call, with CSV export.
- **Stack**: Next.js 16 + TypeScript, Postgres, Docker.

## How it fits together

```
Browser ──SSO──▶ customer's identity provider (OIDC)
   │
   ▼
Next.js app ──▶ Anthropic API (your key)
   │  └─────▶ MCP servers, as the user (their OAuth token, stored encrypted)
   ▼
Postgres: users, servers, encrypted tokens, activity log
```

The app is the MCP client. Claude never talks to MCP servers directly: the app
lists each connected server's tools, passes them to Claude, runs the tool calls
Claude asks for, records them, and feeds the results back. That is why the
servers can sit on a private network and why every call can be logged.

## Try it locally (about five minutes)

The repo includes a stand-in identity provider and an OAuth-protected demo MCP
server ("Demo CRM"), so you can see the whole flow before configuring anything real.

```bash
npm install

# Postgres
docker run -d --name switchboard-db -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER=switchboard -e POSTGRES_PASSWORD=demo -e POSTGRES_DB=switchboard \
  postgres:16-alpine

# Configuration
cp config/tenants.demo.json config/tenants.json
cp .env.example .env
npm run secrets          # paste the two lines it prints into .env
```

Then set these in `.env`:

```
ANTHROPIC_API_KEY=sk-ant-...
DATABASE_URL=postgres://switchboard:demo@localhost:5432/switchboard
ALLOW_INSECURE_HTTP=true
MCP_ALLOW_PRIVATE_NETWORK=true
```

Start the three processes, each in its own terminal:

```bash
npm run demo:idp     # identity provider on :9000
npm run demo:mcp     # Demo CRM MCP server on :9100
npm run dev          # the app on :3000
```

Open http://localhost:3000, continue to sign in (you become `dana@demo.example`),
go to **Connections**, connect **Demo CRM**, approve, then ask in **Chat**:
"Which customers does Priya own?" The tool call shows in the transcript and in
**Activity**.

The two demo scripts are for local use only. They sign in anyone without a
password and keep everything in memory.

## Run it for real with Docker

1. **Configuration**

   ```bash
   cp .env.example .env
   npm run secrets                      # or: node scripts/gen-secrets.mjs
   cp config/tenants.example.json config/tenants.json
   ```

   In `.env` set `APP_URL` (the public https address), `ANTHROPIC_API_KEY`,
   `SESSION_SECRET`, `ENCRYPTION_KEY`, `POSTGRES_PASSWORD` (letters and digits
   only, since it goes into a connection URL), and any client secrets your
   tenants file references.

   `config/tenants.json` must exist before the first start, otherwise Docker
   creates a directory in its place.

2. **Start**

   ```bash
   docker compose up -d --build
   ```

   The app listens on port 3000 and creates its tables on first start. Put a
   TLS-terminating reverse proxy (Caddy, nginx, a cloud load balancer) in front
   of it and point `APP_URL` at that address. Chat responses are streamed, so
   turn off response buffering for `/api/chat` if your proxy buffers by default.

3. **Back up** the `pgdata` volume and keep `ENCRYPTION_KEY` safe. Without the
   key, stored MCP connections cannot be decrypted and users have to reconnect.

## Adding a customer organization

Add an entry to `config/tenants.json`. The file is re-read when it changes; no
restart needed.

```json
{
  "slug": "acme",
  "name": "Acme Corp",
  "domains": ["acme.com"],
  "oidc": {
    "issuer": "https://login.acme.com/realms/main",
    "clientId": "switchboard",
    "clientSecret": "${ACME_OIDC_CLIENT_SECRET}"
  },
  "admins": ["it-admin@acme.com"],
  "allowUserServers": true,
  "mcpServers": [{ "name": "Acme Helpdesk", "url": "https://helpdesk.acme.com/mcp" }]
}
```

| Field | Meaning |
| --- | --- |
| `slug` | Short id. Also gives the organization a direct sign-in link: `/login?org=acme`. |
| `domains` | Email domains that route to this organization from the sign-in page. |
| `oidc.issuer` | The provider's issuer URL. The app reads `/.well-known/openid-configuration` from it. |
| `oidc.clientId`, `clientSecret` | From the provider. `${NAME}` is replaced with that environment variable. Omit the secret for a public client (PKCE is always used). |
| `oidc.scopes` | Defaults to `openid profile email`. |
| `admins` | Emails that can see the whole organization's activity. Everyone else sees only their own. |
| `allowUserServers` | Whether members can add their own MCP servers by URL. |
| `mcpServers` | Servers offered to everyone in the organization. Each person still connects with their own account. Optional `clientId`, `clientSecret`, `scope` for servers that need a pre-registered OAuth client. |

**What the customer sets up in their identity provider** (anything that speaks
OpenID Connect, such as Okta, Microsoft Entra ID, Google Workspace, Keycloak or
Auth0): an OIDC web application with the redirect URI

```
<APP_URL>/api/auth/callback
```

and they send you the issuer URL, client ID and client secret.

Users are identified by organization plus the provider's subject id, never by
email alone, so one organization cannot sign in as another's users.

## How MCP connections work

A user adds a server URL (or uses one the organization provides) and clicks
**Connect**. The app then:

1. Calls the server. If it answers without authorization, it is connected.
2. Otherwise follows the MCP authorization spec: reads the server's
   protected-resource and authorization-server metadata, registers itself as an
   OAuth client (dynamic client registration), and sends the user's browser to
   the server's approval page with PKCE.
3. Receives the callback at `<APP_URL>/api/mcp/oauth/callback`, exchanges the
   code, and stores the tokens encrypted (AES-256-GCM) for that user only.

Tokens are refreshed automatically. If a grant is revoked or expires, the server
shows as needing reconnection and Claude tells the user.

For an MCP server that does not support dynamic client registration, register
an OAuth client there by hand with the redirect URI above and supply its client
ID (and secret) in the tenants file, or under "This server gave me a client ID"
when adding a server.

If the MCP server belongs to an app behind the customer's SSO, the approval
step usually completes without a second password prompt, because the user
already has a session with that identity provider.

## Activity log

Recorded for every organization: sign-in and sign-out, servers added, removed,
connected and disconnected, and each tool call with the server, tool, input,
a preview of the result, duration, outcome and a request id that groups the
calls made for one chat message. Rows are append-only from the app's side.

Set `AUDIT_LOG_PAYLOADS=false` to record that a tool ran without storing its
input or result.

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_URL` | required | Public address; basis for both redirect URIs. |
| `ANTHROPIC_API_KEY` | required | Claude API key. |
| `SESSION_SECRET` | required | Signs session cookies (32+ characters). |
| `ENCRYPTION_KEY` | required | 32 bytes, base64. Encrypts stored MCP credentials. |
| `DATABASE_URL` | required | Postgres connection string (compose sets it). |
| `ANTHROPIC_MODEL` | `claude-sonnet-5-5` | Any Claude model id. |
| `ANTHROPIC_MAX_TOKENS` | `8192` | Output limit per model call. |
| `MAX_TOOL_ROUNDS` | `12` | Model and tool round trips allowed per message. |
| `SESSION_HOURS` | `8` | Session length. |
| `APP_NAME` | `Switchboard` | Shown in the UI and to MCP servers on the approval page. |
| `TENANTS_FILE` | `./config/tenants.json` | Path to the organizations file. |
| `AUDIT_LOG_PAYLOADS` | `true` | Store tool inputs and result previews. |
| `MCP_ALLOW_PRIVATE_NETWORK` | `false` | Allow MCP servers on private or loopback addresses. |
| `ALLOW_INSECURE_HTTP` | `false` | Allow `http://` providers and servers. Development only. |

## Security notes

- **Server URLs are user input.** By default the app refuses MCP and OAuth
  endpoints that are not https or that resolve to private, loopback or
  link-local addresses, and re-checks every redirect. Turn on
  `MCP_ALLOW_PRIVATE_NETWORK` only if your MCP servers are internal, and then
  consider setting `allowUserServers: false` so only servers you list can be used.
- **Tool results are untrusted text.** The system prompt tells Claude to treat
  them as data, but a hostile MCP server can still try to steer the model.
  Tools run without a confirmation step in this version, so connect servers you trust.
- **State-changing requests** require a same-origin `Origin` header in addition
  to the `SameSite=Lax`, `HttpOnly` session cookie.
- **Sessions** are signed cookies. Signing out clears the cookie; there is no
  server-side revocation list, so keep `SESSION_HOURS` short if that matters.
- **Conversations are not stored.** History lives in the browser tab and is
  sent with each message; refreshing the page starts a new chat. Tool inputs
  and result previews do persist in the activity log unless you turn that off.

## Not in this version

- SAML. Sign-in is OpenID Connect only. A customer whose provider is SAML-only
  needs an OIDC bridge (most providers offer both).
- An admin UI. Organizations are managed in `config/tenants.json`.
- Saved chat history, tool approval prompts, rate limits and usage quotas.

## Project layout

```
src/app/                  pages and API routes
  api/auth/               SSO start, callback, sign-out
  api/mcp/                servers, connect / disconnect, OAuth callback
  api/chat/               streaming chat endpoint
  api/audit/              CSV export
src/lib/
  tenants.ts              organizations file
  oidc.ts, session.ts     sign-in and sessions
  mcp/                    server registry, OAuth credential store, MCP client
  chat/agent.ts           Claude tool-calling loop
  audit.ts                activity log
  net-guard.ts            outbound request checks
  schema.ts               database schema
scripts/                  secret generator and the two local demo servers
```
