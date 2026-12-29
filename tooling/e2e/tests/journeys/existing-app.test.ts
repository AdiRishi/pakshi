import { expect, it } from "vitest";

import { openTidewater } from "../integration/node/tidewater";

it("adds Pakshi to an app that has a counter, a queue and a nightly job of its own", async () => {
  const { address, read, send } = await openTidewater();
  expect(await read("/visits")).toBe("1");
  expect(await read("/robots.txt")).toBe("User-agent: *");
  expect(await read("/about")).toContain("<h1>Our studio</h1>");
  await fetch(`${address}/letters`, { method: "POST", body: "Dear studio" });
  await expect.poll(() => read("/")).toContain("<li>Dear studio</li>");
  await read("/cdn-cgi/handler/scheduled");
  expect(await read("/last-night")).toBe("1 letters");
  expect((await fetch(`${address}/pakshi/definition`)).status).toBe(404);

  // The Runtime asks for the handler, and has to get through the server for development.
  await send("From the form");
  await expect.poll(() => read("/")).toContain("<li>From the form</li>");
}, 120_000);
