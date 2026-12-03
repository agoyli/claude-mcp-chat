import { queryOne } from "./db";
import type { Identity } from "./oidc";

/**
 * A user is identified by (organization, IdP subject). Email is display data
 * only: two organizations can never collide or take over each other's accounts
 * by asserting the same email address.
 */
export async function upsertUser(tenant: string, identity: Identity): Promise<string> {
  const row = await queryOne<{ id: string }>(
    `INSERT INTO users (tenant, sub, email, name)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (tenant, sub)
     DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, last_login_at = now()
     RETURNING id`,
    [tenant, identity.sub, identity.email, identity.name],
  );
  return row!.id;
}
