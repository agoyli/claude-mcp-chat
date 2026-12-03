import { Connections } from "@/components/Connections";
import { Shell } from "@/components/Shell";
import { requireAuth } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function ConnectionsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  const auth = await requireAuth();
  const { connected, error } = await searchParams;

  return (
    <Shell auth={auth} current="/connections">
      <div className="page">
        <h1>Connections</h1>
        <p className="lede">
          Each server here gives Claude tools in one of your apps. You approve access yourself, in that app, so Claude
          can only do what your own account can do. Disconnect at any time.
        </p>
        <Connections
          flash={connected ? { good: `${connected} is connected.` } : error ? { bad: error } : undefined}
          orgName={auth.tenantConfig.name}
        />
      </div>
    </Shell>
  );
}
