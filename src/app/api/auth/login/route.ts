import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { encryptJson } from "@/lib/crypto";
import { env } from "@/lib/env";
import { beginLogin } from "@/lib/oidc";
import { findTenantByEmail, getTenant } from "@/lib/tenants";

export const dynamic = "force-dynamic";

function back(error: string) {
  return NextResponse.redirect(`${env.appUrl}/login?error=${error}`, 303);
}

/** Starts single sign-on. Accepts a work email (routed by domain) or an organization slug. */
export async function POST(request: Request) {
  const form = await request.formData();
  const email = String(form.get("email") ?? "").trim();
  const org = String(form.get("org") ?? "").trim();

  const tenant = org ? getTenant(org) : findTenantByEmail(email);
  if (!tenant) return back("unknown_org");

  try {
    const { url, transaction } = await beginLogin(tenant, email || undefined);
    (await cookies()).set("sb_login", encryptJson(transaction), {
      httpOnly: true,
      secure: env.appUrl.startsWith("https://"),
      sameSite: "lax",
      path: "/api/auth",
      maxAge: 600,
    });
    return NextResponse.redirect(url, 303);
  } catch (error) {
    console.error(`[auth] could not start sign-in for ${tenant.slug}`, error);
    return back("idp_unreachable");
  }
}
