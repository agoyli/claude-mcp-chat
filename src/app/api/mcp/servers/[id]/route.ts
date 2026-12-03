import { audit } from "@/lib/audit";
import { getServer, removeUserServer } from "@/lib/mcp/servers";
import { getAuth, isSameOrigin, jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuth();
  if (!auth) return jsonError(401, "Sign in to continue.");
  if (!isSameOrigin(request)) return jsonError(403, "Cross-site request refused.");

  const { id } = await params;
  const server = await getServer(auth, id);
  if (!server) return jsonError(404, "Server not found.");
  if (!(await removeUserServer(auth, id))) {
    return jsonError(403, "This server is provided by your organization and cannot be removed here.");
  }
  await audit({
    tenant: auth.tenant,
    userId: auth.userId,
    userEmail: auth.email,
    event: "server_removed",
    status: "ok",
    serverName: server.name,
    serverUrl: server.url,
  });
  return Response.json({ ok: true });
}
