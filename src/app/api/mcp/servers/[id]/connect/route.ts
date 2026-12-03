import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { describeError, listAllTools, openClient, UnauthorizedError } from "@/lib/mcp/client";
import { DbOAuthProvider } from "@/lib/mcp/oauth-provider";
import { getServer, markConnected } from "@/lib/mcp/servers";
import { BlockedUrlError } from "@/lib/net-guard";
import { getAuth, isSameOrigin, jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Connects the signed-in user to a server. Responds with either
 *   { status: "connected", tools }            the server needed no (new) authorization
 *   { status: "authorize", url }              send the browser here to approve access
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuth();
  if (!auth) return jsonError(401, "Sign in to continue.");
  if (!isSameOrigin(request)) return jsonError(403, "Cross-site request refused.");

  const { id } = await params;
  const server = await getServer(auth, id);
  if (!server) return jsonError(404, "Server not found.");

  const provider = new DbOAuthProvider(auth.userId, server, true);
  try {
    const client = await openClient(server, provider);
    let tools = 0;
    try {
      tools = (await listAllTools(client)).length;
    } finally {
      await client.close().catch(() => {});
    }
    await markConnected(auth.userId, server.id);
    await audit({
      tenant: auth.tenant,
      userId: auth.userId,
      userEmail: auth.email,
      event: "server_connected",
      status: "ok",
      serverName: server.name,
      serverUrl: server.url,
    });
    return Response.json({ status: "connected", tools });
  } catch (error) {
    if (error instanceof UnauthorizedError && provider.authorizationUrl) {
      // The authorization endpoint comes from the remote server's metadata. Only hand the
      // browser a real web URL, never something like a javascript: URL.
      const target = provider.authorizationUrl;
      const allowed = target.protocol === "https:" || (target.protocol === "http:" && env.allowInsecureHttp);
      if (!allowed) return jsonError(502, `${server.name} returned an authorization address this app will not open.`);
      return Response.json({ status: "authorize", url: target.toString() });
    }
    const message =
      error instanceof BlockedUrlError
        ? error.message
        : `Could not connect to ${server.name}: ${describeError(error)}`;
    await audit({
      tenant: auth.tenant,
      userId: auth.userId,
      userEmail: auth.email,
      event: "server_connected",
      status: "error",
      serverName: server.name,
      serverUrl: server.url,
      detail: describeError(error),
    });
    return jsonError(502, message);
  }
}
