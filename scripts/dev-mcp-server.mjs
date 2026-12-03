// LOCAL DEMO ONLY. A small MCP server ("Demo CRM") protected by OAuth, with
// dynamic client registration and a consent page, so you can try the
// Connect flow end to end. Data lives in memory.
import { randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { InvalidGrantError, InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { requireBearerAuth } from "@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js";
import { getOAuthProtectedResourceMetadataUrl, mcpAuthRouter } from "@modelcontextprotocol/sdk/server/auth/router.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const port = Number(process.env.DEMO_MCP_PORT) || 9100;
const base = new URL(`http://localhost:${port}`);
const mcpUrl = new URL("/mcp", base);

// ---------- OAuth authorization server (in memory) ----------

const clients = new Map();
const pending = new Map(); // consent requests waiting for Approve
const codes = new Map();
const accessTokens = new Map();
const refreshTokens = new Map();

function issueTokens(clientId, scopes) {
  const access = randomUUID();
  const refresh = randomUUID();
  accessTokens.set(access, { clientId, scopes, expiresAt: Math.floor(Date.now() / 1000) + 3600 });
  refreshTokens.set(refresh, { clientId, scopes });
  return { access_token: access, token_type: "bearer", expires_in: 3600, refresh_token: refresh, scope: scopes.join(" ") };
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const provider = {
  clientsStore: {
    getClient: async (id) => clients.get(id),
    registerClient: async (client) => {
      clients.set(client.client_id, client);
      return client;
    },
  },
  async authorize(client, params, res) {
    const requestId = randomUUID();
    pending.set(requestId, { client, params });
    res.type("html").send(`<!doctype html><meta charset="utf-8"><title>Demo CRM</title>
      <body style="font-family:system-ui;max-width:420px;margin:15vh auto;padding:0 20px">
      <h1 style="font-size:1.4rem">Demo CRM</h1>
      <p><strong>${escapeHtml(client.client_name ?? client.client_id)}</strong> wants to read customers and add notes as you.</p>
      <form method="post" action="/approve">
        <input type="hidden" name="request" value="${requestId}">
        <button name="decision" value="approve" style="padding:8px 14px">Approve</button>
        <button name="decision" value="deny" style="padding:8px 14px">Deny</button>
      </form></body>`);
  },
  async challengeForAuthorizationCode(_client, code) {
    const entry = codes.get(code);
    if (!entry) throw new InvalidGrantError("Invalid authorization code");
    return entry.params.codeChallenge;
  },
  async exchangeAuthorizationCode(client, code) {
    const entry = codes.get(code);
    if (!entry || entry.client.client_id !== client.client_id) throw new InvalidGrantError("Invalid authorization code");
    codes.delete(code);
    return issueTokens(client.client_id, entry.params.scopes?.length ? entry.params.scopes : ["crm"]);
  },
  async exchangeRefreshToken(client, refreshToken) {
    const entry = refreshTokens.get(refreshToken);
    if (!entry || entry.clientId !== client.client_id) throw new InvalidGrantError("Invalid refresh token");
    refreshTokens.delete(refreshToken);
    return issueTokens(client.client_id, entry.scopes);
  },
  async verifyAccessToken(token) {
    const entry = accessTokens.get(token);
    if (!entry || entry.expiresAt < Date.now() / 1000) throw new InvalidTokenError("Invalid or expired token");
    return { token, clientId: entry.clientId, scopes: entry.scopes, expiresAt: entry.expiresAt };
  },
};

// ---------- the CRM tools ----------

const customers = [
  { id: "C-1001", name: "Northwind Traders", plan: "Enterprise", owner: "Priya Shah", renewal: "2027-02-01", notes: [] },
  { id: "C-1002", name: "Blue Harbor Logistics", plan: "Team", owner: "Marcus Lee", renewal: "2027-01-15", notes: [] },
  { id: "C-1003", name: "Fennel & Fig Catering", plan: "Starter", owner: "Priya Shah", renewal: "2027-06-30", notes: [] },
];

function buildServer() {
  const server = new McpServer({ name: "demo-crm", version: "1.0.0" });
  const text = (value) => ({ content: [{ type: "text", text: JSON.stringify(value, null, 2) }] });

  server.registerTool(
    "search_customers",
    {
      description: "Search customers by name, plan or account owner. Empty query lists all customers.",
      inputSchema: { query: z.string().describe("Text to look for").default("") },
    },
    async ({ query }) => {
      const q = query.toLowerCase();
      const hits = customers.filter((c) => [c.name, c.plan, c.owner].some((f) => f.toLowerCase().includes(q)));
      return text(hits.map(({ notes, ...rest }) => ({ ...rest, noteCount: notes.length })));
    },
  );
  server.registerTool(
    "get_customer",
    { description: "Get one customer with its notes.", inputSchema: { id: z.string().describe("Customer id, like C-1001") } },
    async ({ id }) => {
      const customer = customers.find((c) => c.id === id);
      return customer ? text(customer) : { isError: true, content: [{ type: "text", text: `No customer with id ${id}` }] };
    },
  );
  server.registerTool(
    "add_note",
    {
      description: "Add a note to a customer record.",
      inputSchema: { id: z.string().describe("Customer id"), note: z.string().min(1).describe("Note text") },
    },
    async ({ id, note }) => {
      const customer = customers.find((c) => c.id === id);
      if (!customer) return { isError: true, content: [{ type: "text", text: `No customer with id ${id}` }] };
      customer.notes.push({ at: new Date().toISOString(), text: note });
      return text({ saved: true, noteCount: customer.notes.length });
    },
  );
  return server;
}

// ---------- HTTP ----------

const app = express();
app.use(express.json());

app.use(
  mcpAuthRouter({
    provider,
    issuerUrl: base,
    resourceServerUrl: mcpUrl,
    scopesSupported: ["crm"],
    resourceName: "Demo CRM",
  }),
);

app.post("/approve", express.urlencoded({ extended: false }), (req, res) => {
  const entry = pending.get(req.body.request);
  if (!entry) return res.status(400).send("This approval request has expired.");
  pending.delete(req.body.request);
  const target = new URL(entry.params.redirectUri);
  if (entry.params.state) target.searchParams.set("state", entry.params.state);
  if (req.body.decision === "approve") {
    const code = randomUUID();
    codes.set(code, entry);
    target.searchParams.set("code", code);
  } else {
    target.searchParams.set("error", "access_denied");
    target.searchParams.set("error_description", "You chose Deny");
  }
  res.redirect(target.toString());
});

const bearer = requireBearerAuth({
  verifier: provider,
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpUrl),
});

app.post("/mcp", bearer, async (req, res) => {
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    transport.close();
    server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", bearer, (_req, res) => {
  res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
});

app.listen(port, "127.0.0.1", () => console.log(`Demo CRM MCP server: ${mcpUrl}`));
