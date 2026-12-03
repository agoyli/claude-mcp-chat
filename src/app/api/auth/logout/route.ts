import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { destroySession, getAuth, isSameOrigin } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  if (isSameOrigin(request)) {
    const auth = await getAuth();
    if (auth) {
      await audit({ tenant: auth.tenant, userId: auth.userId, userEmail: auth.email, event: "logout", status: "ok" });
    }
    await destroySession();
  }
  return NextResponse.redirect(`${env.appUrl}/login`, 303);
}
