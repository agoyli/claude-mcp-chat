import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import { env } from "./env";

/**
 * Users can point this server at any MCP URL, and MCP servers in turn name
 * their own OAuth endpoints. Every outbound request made on that basis goes
 * through guardedFetch so it cannot be aimed at internal services
 * (cloud metadata endpoints, localhost, the database, and so on).
 *
 * Set MCP_ALLOW_PRIVATE_NETWORK=true if your MCP servers live on a private
 * network, and ALLOW_INSECURE_HTTP=true for plain-http local development.
 */

const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(net, prefix, "ipv4");
}
for (const [net, prefix] of [
  ["::", 127], // :: and ::1
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(net, prefix, "ipv6");
}

export function isPrivateAddress(address: string): boolean {
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return blocked.check(mapped[1], "ipv4");
  const family = isIP(address);
  if (family === 4) return blocked.check(address, "ipv4");
  if (family === 6) return blocked.check(address, "ipv6");
  return true; // not an IP address at all: refuse
}

export class BlockedUrlError extends Error {}

export async function assertUrlAllowed(input: string | URL): Promise<URL> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new BlockedUrlError("That is not a valid URL.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && env.allowInsecureHttp)) {
    throw new BlockedUrlError("The URL must start with https://");
  }
  if (url.username || url.password) {
    throw new BlockedUrlError("URLs with embedded credentials are not accepted.");
  }
  if (env.allowPrivateNetwork) return url;

  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await lookup(host, { all: true })).map((a) => a.address);
    } catch {
      throw new BlockedUrlError(`Could not resolve ${host}.`);
    }
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw new BlockedUrlError(`${host} is on a private or local network, which this deployment does not allow.`);
  }
  return url;
}

const MAX_REDIRECTS = 5;

/**
 * fetch() that validates the destination, and re-validates every redirect hop.
 * Redirects are only followed for GET/HEAD; anything else is returned as-is.
 */
export async function guardedFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  let url = input instanceof Request ? input.url : input.toString();
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();

  for (let hop = 0; ; hop++) {
    await assertUrlAllowed(url);
    const response = await fetch(hop === 0 ? input : url, { ...init, redirect: "manual" });
    const location = response.headers.get("location");
    const isRedirect = response.status >= 300 && response.status < 400 && location;
    if (!isRedirect || (method !== "GET" && method !== "HEAD")) return response;
    if (hop >= MAX_REDIRECTS) throw new BlockedUrlError("Too many redirects.");
    await response.body?.cancel().catch(() => {});
    url = new URL(location, url).toString();
  }
}
