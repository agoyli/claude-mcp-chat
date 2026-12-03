import { Chat } from "@/components/Chat";
import { Lines } from "@/components/Lines";
import { Shell } from "@/components/Shell";
import { listServers } from "@/lib/mcp/servers";
import { requireAuth } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const auth = await requireAuth();
  const servers = await listServers(auth);
  const connected = servers.filter((s) => s.connectedAt).map((s) => s.name);

  return (
    <Shell auth={auth} current="/" lines={<Lines initial={connected} />}>
      <Chat firstName={(auth.name || "").split(" ")[0]} connected={connected} />
    </Shell>
  );
}
