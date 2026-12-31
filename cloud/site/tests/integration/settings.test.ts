import { NoProject } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { listSecrets } from "../../src/projects/secrets";
import { grant, invite, join, local, outside } from "../cloud";

it("asks for the secrets that a site needs, and goes online without payment keys", async () => {
  const zoe = await invite("zoe");
  const { params, ask } = zoe;
  const set = async (name: string, reader: "site" | "runtime") => {
    await ask((cloud) =>
      cloud.secrets.set({ params: { ...params, name }, payload: { value: "a value", reader } }),
    );
    await local.advance("0 minutes");
  };

  await zoe.deploy("shop");
  expect((await zoe.status()).refused?.reason).toContain("WEATHER_KEY");
  const project = await zoe.opened();
  const { missing } = await zoe.visitor.run(() => listSecrets(project));
  expect(missing[0]).toEqual({ name: "WEATHER_KEY", reader: "site", company: null });

  // It was the last one, so nobody has to deploy again.
  await set("WEATHER_KEY", "site");
  expect(await zoe.page()).toBe("shop");
  const keys = [
    { company: "Stripe", name: "STRIPE_ACCOUNT" },
    { company: "Stripe", name: "STRIPE_SECRET_KEY" },
  ];
  expect(await zoe.status()).toMatchObject({ refused: null, missingKeys: keys });
  for (const { name } of keys) await set(name, "runtime");
  expect((await zoe.status()).missingKeys).toEqual([]);
  const listed = await ask((cloud) => cloud.secrets.list({ params }));
  expect(listed).toEqual({
    site: ["WEATHER_KEY"],
    runtime: ["STRIPE_ACCOUNT", "STRIPE_SECRET_KEY"],
  });
});

it("makes a domain the main address once it works, and gives that up when it goes", async () => {
  const max = await invite("max");
  const { params } = max;
  await max.deploy("one");
  const { ask, id } = await join(max, "designer@example.com", "member");
  const add = async (hostname: string) => {
    const found = await ask((cloud) =>
      cloud.domains.connect({ params: { ...params, hostname }, payload: { main: false } }),
    );
    await local.advance("0 minutes");
    return found;
  };
  const hostname = "www.max.example";
  const original = "https://max-site.sites.example";
  const list = () => ask((cloud) => cloud.domains.list({ params }));
  const stopReading = await grant(max, id, "domains.read");
  expect(await list()).toMatchObject({ main: original, domains: [] });
  await expect(add(hostname)).rejects.toThrow(NoProject);
  await stopReading();
  await grant(max, id, "domains.manage");
  const first = await add(hostname);
  expect(first).toMatchObject({ state: "unproven", main: false, mainAddress: original });
  await expect(list()).rejects.toThrow(NoProject);
  await expect(ask((cloud) => cloud.project.status({ params }))).rejects.toThrow(NoProject);
  await outside({ records: first.records.filter(({ type }) => type === "TXT") });
  expect(await add(hostname)).toMatchObject({ state: "waiting", main: false });
  expect((await max.status()).address).toBe(original);
  await outside({ hostnames: "active" });
  expect(await add(hostname)).toMatchObject({
    state: "ready",
    main: true,
    mainAddress: `https://${hostname}`,
  });
  expect(await max.status()).toMatchObject({ address: `https://${hostname}`, working: null });

  const other = "shop.max.example";
  expect(await add(other)).toMatchObject({ main: false, mainAddress: `https://${hostname}` });
  await ask((cloud) => cloud.domains.remove({ params: { ...params, hostname: other } }));

  await outside({ hostnames: "renewing" });
  expect(await add(hostname)).toMatchObject({ state: "ready", main: true });
  await outside({ hostnames: "pending" });
  expect(await add(hostname)).toMatchObject({
    state: "waiting",
    main: false,
    mainAddress: original,
  });
  expect((await max.status()).address).toBe(original);
  await outside({ hostnames: "active" });
  expect(await add(hostname)).toMatchObject({ state: "ready", main: true });

  const { main } = await ask((cloud) => cloud.domains.remove({ params: { ...params, hostname } }));
  await local.advance("0 minutes");
  expect(main).toBe(original);
  expect(await max.status()).toMatchObject({ address: main, working: null, refused: null });
  expect((await max.ask((cloud) => cloud.domains.list({ params }))).domains).toEqual([]);
});
