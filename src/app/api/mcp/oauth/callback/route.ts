import { auth as mcpAuth } from "@modelcontextprotocol/sdk/client/auth.js";
import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { describeError } from "@/lib/mcp/client";
import { DbOAuthProvider, findPendingAuthorization } from "@/lib/mcp/oauth-provider";
import { getServer, markConnected } from "@/lib/mcp/servers";
import { guardedFetch } from "@/lib/net-guard";
import { getAuth } from "@/lib/session";

export const dynamic = "force-dynamic";

function back(params: Record<string, string>) {
  return NextResponse.redirect(`${env.appUrl}/connections?${new URLSearchParams(params)}`, 303);
}

/** Where an MCP server's authorization page sends the user back to. */
export async function GET(request: Request) {
  const auth = await getAuth();
  if (!auth) return NextResponse.redirect(`${env.appUrl}/login`, 303);

  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  const oauthError = url.searchParams.get("error");

  // The state ties this callback to an authorization this same user started.
  const pending = state ? await findPendingAuthorization(auth.userId, state) : undefined;
  const server = pending && (await getServer(auth, pending.serverId));
  if (!server) return back({ error: "That authorization request expired. Connect again." });

  const record = (status: "ok" | "error", detail?: string) =>
    audit({
      tenant: auth.tenant,
      userId: auth.userId,
      userEmail: auth.email,
      event: "server_connected",
      status,
      serverName: server.name,
      serverUrl: server.url,
      detail,
    });

  if (oauthError || !code) {
    const reason = url.searchParams.get("error_description") || oauthError || "no authorization code returned";
    await record("error", reason);
    return back({ error: `${server.name} did not grant access: ${reason}`.slice(0, 300) });
  }

  try {
    const provider = new DbOAuthProvider(auth.userId, server, false);
    const result = await mcpAuth(provider, {
      serverUrl: server.url,
      authorizationCode: code,
      fetchFn: guardedFetch,
    });
    if (result !== "AUTHORIZED") throw new Error("authorization was not completed");
    await markConnected(auth.userId, server.id);
    await record("ok");
    return back({ connected: server.name });
  } catch (error) {
    await record("error", describeError(error));
    return back({ error: `Could not finish connecting ${server.name}.` });
  }
}
