import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Alchemy falls back to the developer's saved Cloudflare login. Import this module first, so that
// a deployment test can neither find that login nor reach an account.
const home = mkdtempSync(join(tmpdir(), "standalone-home-"));
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
process.env.HOME = home;
process.env.TMPDIR = home;
process.env.CLOUDFLARE_ACCOUNT_ID = "a".repeat(32);
process.env.CLOUDFLARE_API_TOKEN = "no-account";
delete process.env.ALCHEMY_PROFILE;
// Local Workers find each other by name in a registry shared by the whole machine.
process.env.XDG_STATE_HOME = join(home, "state");

const send = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const { hostname } = new URL(input instanceof Request ? input.url : input);
  if (hostname !== "localhost" && hostname !== "127.0.0.1")
    throw new Error(`A deployment test tried to reach ${hostname}.`);
  return send(input, init);
};
