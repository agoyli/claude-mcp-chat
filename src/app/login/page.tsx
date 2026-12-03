import { redirect } from "next/navigation";
import { env } from "@/lib/env";
import { getAuth } from "@/lib/session";
import { getTenant, loadTenants } from "@/lib/tenants";

export const dynamic = "force-dynamic";

const errors: Record<string, string> = {
  unknown_org: "No organization is set up for that email address. Check the address, or ask your administrator for your sign-in link.",
  idp_unreachable: "Your organization's sign-in service could not be reached. Try again in a minute.",
  signin_failed: "Sign-in did not complete. Try again; if it keeps failing, contact your administrator.",
  expired: "That sign-in attempt expired. Start again.",
};

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; org?: string }>;
}) {
  if (await getAuth()) redirect("/");
  const { error, org } = await searchParams;

  // A direct link (/login?org=acme) or a single-organization deployment skips the email step.
  const tenants = loadTenants();
  const direct = (org && getTenant(org)) || (tenants.length === 1 ? tenants[0] : undefined);

  return (
    <div className="signin">
      <div className="signin-card">
        <div>
          <h1>Sign in to {env.appName}</h1>
          <p>
            {direct
              ? `You will be sent to ${direct.name}'s sign-in page.`
              : "Enter your work email and we will send you to your organization's sign-in page."}
          </p>
        </div>
        {error && errors[error] ? (
          <div className="notice bad" role="alert">
            {errors[error]}
          </div>
        ) : null}
        <form method="post" action="/api/auth/login">
          {direct ? (
            <input type="hidden" name="org" value={direct.slug} />
          ) : (
            <div className="field">
              <label htmlFor="email">Work email</label>
              <input className="input" id="email" name="email" type="email" autoComplete="email" required autoFocus />
            </div>
          )}
          <button className="btn primary" type="submit">
            {direct ? `Continue with ${direct.name} single sign-on` : "Continue"}
          </button>
        </form>
      </div>
    </div>
  );
}
