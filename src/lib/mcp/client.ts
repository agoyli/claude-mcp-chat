import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { guardedFetch } from "../net-guard";
import type { DbOAuthProvider } from "./oauth-provider";
import type { McpServer } from "./servers";

export { UnauthorizedError };

const CONNECT_TIMEOUT_MS = 15_000;
const MAX_TOOLS_PER_SERVER = 200;

function newClient(): Client {
  return new Client({ name: "switchboard-chat", version: "0.1.0" }, { capabilities: {} });
}

/**
 * Opens an MCP session as this user. Tries Streamable HTTP, then falls back to
 * the older HTTP+SSE transport. Throws UnauthorizedError when the server wants
 * the user to (re)authorize.
 */
export async function openClient(server: McpServer, provider: DbOAuthProvider): Promise<Client> {
  const url = new URL(server.url);
  let client = newClient();
  try {
    await client.connect(
      new StreamableHTTPClientTransport(url, { authProvider: provider, fetch: guardedFetch }),
      { timeout: CONNECT_TIMEOUT_MS },
    );
    return client;
  } catch (error) {
    await client.close().catch(() => {});
    const legacy = error instanceof StreamableHTTPError && [400, 404, 405].includes(error.code ?? 0);
    if (!legacy) throw error;

    client = newClient();
    try {
      await client.connect(new SSEClientTransport(url, { authProvider: provider, fetch: guardedFetch }), {
        timeout: CONNECT_TIMEOUT_MS,
      });
      return client;
    } catch (fallbackError) {
      await client.close().catch(() => {});
      throw fallbackError instanceof UnauthorizedError ? fallbackError : error;
    }
  }
}

export async function listAllTools(client: Client): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  do {
    const page = await client.listTools(cursor ? { cursor } : undefined, { timeout: CONNECT_TIMEOUT_MS });
    tools.push(...page.tools);
    cursor = page.nextCursor;
  } while (cursor && tools.length < MAX_TOOLS_PER_SERVER);
  return tools.slice(0, MAX_TOOLS_PER_SERVER);
}

/** A short, single-line reason. Remote servers can put anything (even HTML pages) in an error. */
export function describeError(error: unknown): string {
  const text = (error instanceof Error ? error.message : String(error)).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return text.length > 200 ? `${text.slice(0, 200)}…` : text || "unknown error";
}
