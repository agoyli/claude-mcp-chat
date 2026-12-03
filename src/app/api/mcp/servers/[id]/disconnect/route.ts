import { audit } from "@/lib/audit";
import { disconnect, getServer } from "@/lib/mcp/servers";
import { getAuth, isSameOrigin, jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Deletes this user's tokens and client registration for the server. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuth();
  if (!auth) return jsonError(401, "Sign in to continue.");
  if (!isSameOrigin(request)) return jsonError(403, "Cross-site request refused.");

  const { id } = await params;
  const server = await getServer(auth, id);
  if (!server) return jsonError(404, "Server not found.");

  await disconnect(auth.userId, server.id);
  await audit({
    tenant: auth.tenant,
    userId: auth.userId,
    userEmail: auth.email,
    event: "server_disconnected",
    status: "ok",
    serverName: server.name,
    serverUrl: server.url,
  });
  return Response.json({ ok: true });
}
