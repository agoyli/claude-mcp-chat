import { migrate } from "./db";
import { env } from "./env";
import { loadTenants } from "./tenants";

/** Runs once when the server starts: validates configuration and applies the schema. */
export async function boot(): Promise<void> {
  // Touch every required setting so a misconfigured deployment fails at start, not on first use.
  void env.appUrl;
  void env.sessionSecret;
  void env.encryptionKey;
  void env.anthropicApiKey;
  const tenants = loadTenants();

  let lastError: unknown;
  for (let attempt = 1; attempt <= 15; attempt++) {
    try {
      await migrate();
      console.log(`[boot] ready: ${tenants.length} organization(s), model ${env.anthropicModel}`);
      return;
    } catch (error) {
      lastError = error;
      console.warn(`[boot] database not ready (attempt ${attempt}/15)`);
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
  throw lastError;
}
