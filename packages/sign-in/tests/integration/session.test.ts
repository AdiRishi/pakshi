import { env } from "cloudflare:workers";
import { assert, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { initializeSignIn, makeSignIn, passwordRecovery } from "../../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const origin = "https://studio.walks.example";
const credentials = { email: "ada@walks.example", password: "the twelve hills" };

beforeEach(() => initializeSignIn(env.DB));

// Pause at the D1 write so both operations still use Better Auth's real password and session flow.
function beforeWrite(pattern: RegExp, overlap: () => Promise<void>) {
  const prepare = env.DB.prepare.bind(env.DB);
  const pause = vi.spyOn(env.DB, "prepare").mockImplementation((sql) => {
    const statement = prepare(sql);
    if (!pattern.test(sql)) return statement;
    pause.mockRestore();
    const bind = statement.bind.bind(statement);
    statement.bind = (...values) => {
      const bound = bind(...values);
      const all = bound.all.bind(bound);
      bound.all = async () => {
        await overlap();
        return all();
      };
      return bound;
    };
    return statement;
  });
  onTestFinished(() => pause.mockRestore());
}

it("withholds a staff session when a reset finishes after checking the old password", async () => {
  const settings = { db: env.DB, origin, secret: crypto.randomUUID() };
  const staff = makeSignIn(settings);
  assert(await staff.accept({ ...credentials, name: "Ada" }));
  const recovery = passwordRecovery(settings, { id: "ada", email: credentials.email });
  const link = await recovery.issue();
  assert(link);
  beforeWrite(/insert into "staff_session"/iu, async () => {
    assert(await recovery.reset(link.token, "the twenty lakes"));
  });
  expect(await staff.signIn(credentials)).toBeNull();
});
