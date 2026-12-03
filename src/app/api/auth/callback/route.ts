import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { audit } from "@/lib/audit";
import { decryptJson } from "@/lib/crypto";
import { env } from "@/lib/env";
import { completeLogin, type LoginTransaction } from "@/lib/oidc";
import { createSession } from "@/lib/session";
import { getTenant } from "@/lib/tenants";
import { upsertUser } from "@/lib/users";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const jar = await cookies();
  const raw = jar.get("sb_login")?.value;
  jar.set("sb_login", "", { path: "/api/auth", maxAge: 0 });

  let transaction: LoginTransaction | undefined;
  try {
    transaction = decryptJson<LoginTransaction>(raw);
  } catch {
    transaction = undefined;
  }
  const tenant = transaction && getTenant(transaction.tenant);
  if (!transaction || !tenant) {
    return NextResponse.redirect(`${env.appUrl}/login?error=expired`, 303);
  }

  try {
    const identity = await completeLogin(tenant, transaction, new URL(request.url).search);
    const userId = await upsertUser(tenant.slug, identity);
    await createSession({ userId, tenant: tenant.slug, email: identity.email, name: identity.name });
    await audit({ tenant: tenant.slug, userId, userEmail: identity.email, event: "login", status: "ok" });
    return NextResponse.redirect(`${env.appUrl}/`, 303);
  } catch (error) {
    console.error(`[auth] sign-in failed for ${tenant.slug}`, error);
    await audit({
      tenant: tenant.slug,
      event: "login",
      status: "error",
      detail: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.redirect(`${env.appUrl}/login?error=signin_failed`, 303);
  }
}
