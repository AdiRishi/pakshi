import { NoProject, NotNow } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { connectSiteDomain } from "../../src/pages/settings";
import { openProjectFor } from "../../src/people/people";
import { connectDomain } from "../../src/projects/domains";
import { listSecrets, saveSecrets } from "../../src/projects/secrets";
import {
  activity,
  before,
  grant,
  intercept,
  invite,
  join,
  local,
  openInstallation,
  outside,
} from "../cloud";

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

it("stops after the first secret when the owner loses access during a settings change", async () => {
  const { remove } = await openInstallation();
  const owner = await invite("moment");
  await owner.deploy("one");
  const tom = await join(owner, "tom.m@example.com", "owner", ["secrets.set"]);
  const asked = await tom.visitor.run(() =>
    openProjectFor({ id: tom.id }, owner.params.project, "secrets.set"),
  );
  before("/secrets", () => remove(tom.id));
  const secrets = ["ONE_KEY", "TWO_KEY"].map(
    (name) => ({ name, value: "x", reader: "site" }) as const,
  );
  await expect(tom.visitor.run(() => saveSecrets(asked, secrets))).rejects.toThrow("no project");
  await expect(
    tom.visitor.run(() => connectDomain(asked, "www.evil.example", false)),
  ).rejects.toThrow("no project");
  const { ask, params } = owner;
  expect(await ask((cloud) => cloud.secrets.list({ params }))).toMatchObject({ site: ["ONE_KEY"] });
  expect((await ask((cloud) => cloud.domains.list({ params }))).domains).toEqual([]);
  const saved = (await activity(owner)).filter(({ what }) => what === "secret.set");
  expect(saved).toMatchObject([{ about: "ONE_KEY", by: "tom.m@example.com", state: "done" }]);
});

it("leaves no domain or successful connection in the history when DNS refuses the lookup", async () => {
  const owner = await invite("dns");
  await owner.deploy("one");
  const { ask, params } = owner;
  const hostname = "shop.lines.example";
  intercept(({ url }) =>
    new URL(url).hostname === "cloudflare-dns.com"
      ? new Response(null, { status: 503, headers: { "Retry-After": "120" } })
      : undefined,
  );
  await expect(
    ask((cloud) =>
      cloud.domains.connect({ params: { ...params, hostname }, payload: { main: false } }),
    ),
  ).rejects.toThrow(NotNow);
  expect((await ask((cloud) => cloud.domains.list({ params }))).domains).toEqual([]);
  expect((await activity(owner)).filter(({ what }) => what === "domain.connected")).toEqual([]);
});

it("says that the main address stayed when the chosen domain has stopped working", async () => {
  const uma = await invite("uma");
  const { params, ask, visitor } = uma;
  const name = params.project;
  await uma.deploy("one");
  const choose = async (hostname: string, main: boolean) => {
    const answer = await visitor.run(() => connectSiteDomain({ name, hostname, main }));
    await local.advance("0 minutes");
    return answer;
  };
  const hostnames = ["www.uma.example", "shop.uma.example"];
  for (const hostname of hostnames) await choose(hostname, false);
  const { domains } = await ask((cloud) => cloud.domains.list({ params }));
  await outside({
    records: domains.flatMap(({ records }) => records.filter(({ type }) => type === "TXT")),
  });
  for (const hostname of hostnames) await choose(hostname, false);
  await outside({ hostnames: "active" });
  for (const hostname of hostnames) await choose(hostname, false);
  const main = async () => (await ask((cloud) => cloud.domains.list({ params }))).main;
  expect(await main()).toBe("https://www.uma.example");

  await outside({ hostnames: "pending" });
  expect(await choose("shop.uma.example", true)).toMatchObject({
    ok: true,
    value: { main: false, state: "waiting" },
  });
  expect(await main()).toBe("https://www.uma.example");

  await outside({ hostnames: "active" });
  expect(await choose("shop.uma.example", true)).toMatchObject({
    ok: true,
    value: { main: true, state: "ready" },
  });
  expect(await main()).toBe("https://shop.uma.example");
});
