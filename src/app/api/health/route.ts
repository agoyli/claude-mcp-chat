import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Liveness check for Docker and load balancers. Confirms the database answers. */
export async function GET() {
  try {
    await query("SELECT 1");
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
