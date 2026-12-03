import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { env } from "./env";

/**
 * Tenants (customer organizations) are declared in a JSON file, one entry per
 * organization with its own OIDC provider. The file is re-read when it changes,
 * so adding a customer does not need a restart.
 *
 * Any string may reference an environment variable as ${NAME}, which keeps
 * client secrets out of the file.
 */

const mcpServerSchema = z.object({
  name: z.string().min(1).max(60),
  url: z.string().url(),
  /** Optional pre-registered OAuth client, for servers without dynamic client registration. */
  clientId: z.string().optional(),
  clientSecret: z.string().optional(),
  scope: z.string().optional(),
});

const tenantSchema = z.object({
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,40}$/, "slug must be lowercase letters, digits and hyphens"),
  name: z.string().min(1),
  /** Email domains that route to this organization on the sign-in page. */
  domains: z.array(z.string().min(1)).default([]),
  oidc: z.object({
    issuer: z.string().url(),
    clientId: z.string().min(1),
    clientSecret: z.string().optional(),
    scopes: z.string().default("openid profile email"),
  }),
  /** Email addresses that can see the whole organization's activity log. */
  admins: z.array(z.string()).default([]),
  /** Whether members may add their own MCP servers by URL. */
  allowUserServers: z.boolean().default(true),
  /** MCP servers offered to everyone in the organization. Each user still connects individually. */
  mcpServers: z.array(mcpServerSchema).default([]),
});

const fileSchema = z.object({ tenants: z.array(tenantSchema) });

export type Tenant = z.infer<typeof tenantSchema>;
export type TenantMcpServer = z.infer<typeof mcpServerSchema>;

function interpolate(value: unknown): unknown {
  if (typeof value === "string") {
    return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_, name: string) => {
      const resolved = process.env[name];
      if (resolved === undefined) throw new Error(`Tenants file references ${name}, which is not set`);
      return resolved;
    });
  }
  if (Array.isArray(value)) return value.map(interpolate);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v)]));
  }
  return value;
}

let cache: { mtimeMs: number; file: string; tenants: Tenant[] } | undefined;

export function loadTenants(): Tenant[] {
  const file = path.resolve(env.tenantsFile);
  const { mtimeMs } = statSync(file);
  if (cache && cache.file === file && cache.mtimeMs === mtimeMs) return cache.tenants;

  const raw = JSON.parse(readFileSync(file, "utf8"));
  const parsed = fileSchema.parse(interpolate(raw));

  const slugs = new Set<string>();
  const domains = new Set<string>();
  for (const tenant of parsed.tenants) {
    if (slugs.has(tenant.slug)) throw new Error(`Duplicate tenant slug "${tenant.slug}"`);
    slugs.add(tenant.slug);
    tenant.domains = tenant.domains.map((d) => d.toLowerCase().replace(/^@/, ""));
    tenant.admins = tenant.admins.map((a) => a.toLowerCase());
    for (const domain of tenant.domains) {
      if (domains.has(domain)) throw new Error(`Email domain "${domain}" is claimed by two tenants`);
      domains.add(domain);
    }
  }

  cache = { mtimeMs, file, tenants: parsed.tenants };
  return parsed.tenants;
}

export function getTenant(slug: string): Tenant | undefined {
  return loadTenants().find((t) => t.slug === slug);
}

export function findTenantByEmail(email: string): Tenant | undefined {
  const domain = email.trim().toLowerCase().split("@")[1];
  if (!domain) return undefined;
  return loadTenants().find((t) => t.domains.includes(domain));
}

export function isTenantAdmin(tenant: Tenant, email: string | null | undefined): boolean {
  return !!email && tenant.admins.includes(email.toLowerCase());
}
