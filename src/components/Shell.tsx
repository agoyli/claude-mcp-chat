import Link from "next/link";
import { env } from "@/lib/env";
import type { AuthContext } from "@/lib/session";

const links = [
  { href: "/", label: "Chat" },
  { href: "/connections", label: "Connections" },
  { href: "/activity", label: "Activity" },
];

/** Left rail shared by every signed-in page. `lines` is the page's own server list, if it has one. */
export function Shell({
  auth,
  current,
  lines,
  children,
}: {
  auth: AuthContext;
  current: string;
  lines?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          {env.appName}
          <small>{auth.tenantConfig.name}</small>
        </div>
        <nav className="nav" aria-label="Main">
          {links.map((link) => (
            <Link key={link.href} href={link.href} aria-current={current === link.href ? "page" : undefined}>
              {link.label}
            </Link>
          ))}
        </nav>
        {lines}
        <div className="who">
          <strong>{auth.name || auth.email || "Signed in"}</strong>
          {auth.name && auth.email ? <span>{auth.email}</span> : null}
          <form method="post" action="/api/auth/logout">
            <button className="btn quiet" type="submit">
              Sign out
            </button>
          </form>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
