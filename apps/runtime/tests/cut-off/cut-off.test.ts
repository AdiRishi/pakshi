import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

const site = exports.default({ props: { door: "site" } });
const post = (path: string, body: string, type = "application/json") =>
  site.fetch(
    new Request(`https://runtime${path}`, {
      method: "POST",
      body,
      headers: { "Content-Type": type },
    }),
  );

it("answers a visitor whose request was cut off by new code", async () => {
  const page = await site.fetch(new Request("https://runtime/pakshi/files/photo"));
  expect(await page.json()).toMatchObject({ times: 2 });
  const call = await post("/call", '{"call":"data.list"}');
  expect(await call.json()).toEqual({ times: 2, body: '{"call":"data.list"}', isAgain: true });
});

it("never sends a form twice", async () => {
  const cutOff = await post("/pakshi/forms/questions", "question=Why", "text/plain");
  // Nobody knows whether it was saved.
  expect([cutOff.status, await cutOff.json()]).toEqual([
    503,
    { failed: expect.stringContaining("Something went wrong"), request: expect.any(String) },
  ]);
  const later = await post("/pakshi/forms/questions", "question=How", "text/plain");
  expect(await later.json()).toEqual({ times: 2, body: "question=How", isAgain: false });
});
