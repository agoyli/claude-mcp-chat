import * as oidc from "openid-client";
import { env } from "./env";
import type { Tenant } from "./tenants";

/** One OIDC login in flight. Stored encrypted in a short-lived cookie. */
export interface LoginTransaction {
  tenant: string;
  state: string;
  nonce: string;
  codeVerifier: string;
}

export interface Identity {
  sub: string;
  email: string | null;
  name: string | null;
}

const TTL_MS = 60 * 60 * 1000;
const configs = new Map<string, { key: string; at: number; config: oidc.Configuration }>();

async function configFor(tenant: Tenant): Promise<oidc.Configuration> {
  const key = `${tenant.oidc.issuer}|${tenant.oidc.clientId}|${tenant.oidc.clientSecret ?? ""}`;
  const cached = configs.get(tenant.slug);
  if (cached && cached.key === key && Date.now() - cached.at < TTL_MS) return cached.config;

  const issuer = new URL(tenant.oidc.issuer);
  if (issuer.protocol !== "https:" && !env.allowInsecureHttp) {
    throw new Error(`OIDC issuer for "${tenant.slug}" must use https`);
  }
  const config = await oidc.discovery(
    issuer,
    tenant.oidc.clientId,
    tenant.oidc.clientSecret || undefined,
    tenant.oidc.clientSecret ? undefined : oidc.None(),
    issuer.protocol === "http:" ? { execute: [oidc.allowInsecureRequests] } : undefined,
  );
  configs.set(tenant.slug, { key, at: Date.now(), config });
  return config;
}

export function redirectUri(): string {
  return `${env.appUrl}/api/auth/callback`;
}

export async function beginLogin(
  tenant: Tenant,
  loginHint?: string,
): Promise<{ url: URL; transaction: LoginTransaction }> {
  const config = await configFor(tenant);
  const transaction: LoginTransaction = {
    tenant: tenant.slug,
    state: oidc.randomState(),
    nonce: oidc.randomNonce(),
    codeVerifier: oidc.randomPKCECodeVerifier(),
  };
  const parameters: Record<string, string> = {
    redirect_uri: redirectUri(),
    scope: tenant.oidc.scopes,
    state: transaction.state,
    nonce: transaction.nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(transaction.codeVerifier),
    code_challenge_method: "S256",
  };
  if (loginHint) parameters.login_hint = loginHint;
  return { url: oidc.buildAuthorizationUrl(config, parameters), transaction };
}

/**
 * Exchanges the authorization code and validates the ID token (signature,
 * issuer, audience, nonce, expiry are checked by openid-client).
 */
export async function completeLogin(
  tenant: Tenant,
  transaction: LoginTransaction,
  callbackSearch: string,
): Promise<Identity> {
  const config = await configFor(tenant);
  // Rebuild the URL from APP_URL: behind a proxy the request URL is the internal one.
  const currentUrl = new URL(`${redirectUri()}${callbackSearch}`);
  const tokens = await oidc.authorizationCodeGrant(config, currentUrl, {
    pkceCodeVerifier: transaction.codeVerifier,
    expectedState: transaction.state,
    expectedNonce: transaction.nonce,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  if (!claims?.sub) throw new Error("ID token has no subject");

  let email = typeof claims.email === "string" ? claims.email : null;
  let name = typeof claims.name === "string" ? claims.name : null;
  if ((!email || !name) && tokens.access_token && config.serverMetadata().userinfo_endpoint) {
    try {
      const info = await oidc.fetchUserInfo(config, tokens.access_token, claims.sub);
      email ??= typeof info.email === "string" ? info.email : null;
      name ??= typeof info.name === "string" ? info.name : null;
    } catch {
      // Userinfo is a convenience; the verified ID token is what signs the user in.
    }
  }
  if (!name && typeof claims.preferred_username === "string") name = claims.preferred_username;
  return { sub: claims.sub, email, name };
}
