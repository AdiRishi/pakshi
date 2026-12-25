import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

it("counts the emails of each project", async () => {
  const take = (project: string) => env.EMAIL_COUNTS.getByName(project).take(2);
  expect([await take("walks"), await take("walks"), await take("walks")]).toEqual([
    true,
    true,
    false,
  ]);
  expect(await take("songs")).toBe(true);
});
