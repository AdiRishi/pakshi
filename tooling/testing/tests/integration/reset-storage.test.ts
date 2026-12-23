import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

it.each(["first", "second"])("starts the %s test with empty D1 storage", async () => {
  await env.DB.exec("CREATE TABLE submissions (id INTEGER PRIMARY KEY)");
  await env.DB.exec("INSERT INTO submissions DEFAULT VALUES");
  expect(await env.DB.prepare("SELECT id FROM submissions").first("id")).toBe(1);
});
