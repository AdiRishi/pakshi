import { CloudApi } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { getRouter } from "../../src/router";
import { local } from "../cloud";

it("refuses a neighbouring page on every website route, even with a signed-in visitor", async () => {
  const visitor = await local.visitor({ email: "asha@example.com" });
  const paths = new Set(Object.values(getRouter().routesById).map(({ fullPath }) => fullPath));
  const pages = [...paths, "/pakshi/account", "/_serverFn/example"].flatMap((path) =>
    ["GET", "POST"].map((method) => ({ method, path })),
  );
  const commands = Object.values(CloudApi.groups).flatMap(({ endpoints }) =>
    Object.values(endpoints),
  );
  for (const { method, path } of [...pages, ...commands]) {
    const address = path.replaceAll(/[:$]\w*/gu, "walks");
    const response = await visitor.fetch(address, {
      method,
      headers: { "Sec-Fetch-Site": "same-site" },
    });
    expect({ method, address, status: response.status }).toEqual({ method, address, status: 403 });
    expect(response.headers.getSetCookie()).toEqual([]);
  }
});

it("opens a bookmarked address without giving the first request private data", async () => {
  const visitor = await local.visitor({ email: "asha@example.com" });
  const page = "/pakshi/account";
  const read = (headers: Record<string, string>) => visitor.fetch(page, { headers });
  const first = await read({
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Dest": "document",
  });
  expect(first.status).toBe(200);
  expect(await first.text()).not.toContain("asha@example.com");
  const oldBrowser = await read({ Accept: "text/html" });
  expect([oldBrowser.status, await oldBrowser.text()]).toEqual([
    403,
    expect.stringContaining("Update your browser"),
  ]);
  const others: Record<string, string>[] = [
    {},
    { Origin: "https://other.test" },
    { "Sec-Fetch-Site": "cross-site" },
  ];
  for (const headers of others) expect((await read(headers)).status).toBe(403);
  const own = await read({ "Sec-Fetch-Site": "same-origin" });
  expect(await own.text()).toContain("asha@example.com");
});
