import { z } from "zod";
import { audit } from "@/lib/audit";
import { addUserServer, listServers, ServerInputError, type McpServer } from "@/lib/mcp/servers";
import { BlockedUrlError } from "@/lib/net-guard";
import { getAuth, isSameOrigin, jsonError } from "@/lib/session";

export const dynamic = "force-dynamic";

function view(server: McpServer) {
  return {
    id: server.id,
    name: server.name,
    url: server.url,
    shared: server.ownerUserId === null,
    connected: server.connectedAt !== null,
  };
}

export async function GET() {
  const auth = await getAuth();
  if (!auth) return jsonError(401, "Sign in to continue.");
  const servers = await listServers(auth);
  return Response.json({ servers: servers.map(view), canAdd: auth.tenantConfig.allowUserServers });
}

const bodySchema = z.object({
  name: z.string().max(60).default(""),
  url: z.string().min(1).max(2000),
  clientId: z.string().max(500).optional(),
  clientSecret: z.string().max(2000).optional(),
  scope: z.string().max(500).optional(),
});

export async function POST(request: Request) {
  const auth = await getAuth();
  if (!auth) return jsonError(401, "Sign in to continue.");
  if (!isSameOrigin(request)) return jsonError(403, "Cross-site request refused.");

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(400, "Enter the server's URL.");

  try {
    const server = await addUserServer(auth, parsed.data);
    await audit({
      tenant: auth.tenant,
      userId: auth.userId,
      userEmail: auth.email,
      event: "server_added",
      status: "ok",
      serverName: server.name,
      serverUrl: server.url,
    });
    return Response.json({ server: view(server) }, { status: 201 });
  } catch (error) {
    if (error instanceof ServerInputError || error instanceof BlockedUrlError) {
      return jsonError(400, error.message);
    }
    throw error;
  }
}
