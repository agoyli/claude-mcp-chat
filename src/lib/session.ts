import { SignJWT, jwtVerify } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { env } from "./env";
import { getTenant, isTenantAdmin, type Tenant } from "./tenants";

const COOKIE = "sb_session";

export interface Session {
  userId: string;
  tenant: string;
  email: string | null;
  name: string | null;
}

export interface AuthContext extends Session {
  tenantConfig: Tenant;
  isAdmin: boolean;
}

function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: env.appUrl.startsWith("https://"),
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export async function createSession(session: Session): Promise<void> {
  const maxAge = env.sessionHours * 3600;
  const token = await new SignJWT({ ...session })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${maxAge}s`)
    .sign(env.sessionSecret);
  (await cookies()).set(COOKIE, token, cookieOptions(maxAge));
}

export async function destroySession(): Promise<void> {
  (await cookies()).set(COOKIE, "", cookieOptions(0));
}

/** Returns the signed-in user, or undefined. Rejects sessions whose organization was removed. */
export async function getAuth(): Promise<AuthContext | undefined> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return undefined;
  try {
    const { payload } = await jwtVerify(token, env.sessionSecret, { algorithms: ["HS256"] });
    const session = payload as unknown as Session;
    if (!session.userId || !session.tenant) return undefined;
    const tenantConfig = getTenant(session.tenant);
    if (!tenantConfig) return undefined;
    return {
      userId: session.userId,
      tenant: session.tenant,
      email: session.email ?? null,
      name: session.name ?? null,
      tenantConfig,
      isAdmin: isTenantAdmin(tenantConfig, session.email),
    };
  } catch {
    return undefined;
  }
}

/** For pages: redirects to the sign-in page when there is no session. */
export async function requireAuth(): Promise<AuthContext> {
  const auth = await getAuth();
  if (!auth) redirect("/login");
  return auth;
}

/**
 * For state-changing API routes. Session cookies are SameSite=Lax; this adds an
 * Origin check so another site cannot post on the user's behalf.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(env.appUrl).origin;
  } catch {
    return false;
  }
}

export function jsonError(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}
