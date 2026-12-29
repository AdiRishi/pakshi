import { acceptedFormats, type SiteDefinition } from "@repo/definition";
import { commandVersion, fromPakshi } from "@repo/definition/hosting";
import { runtimeWorker, startLocalRuntime } from "@repo/local";
import { expect, it, onTestFinished } from "vitest";

import type { openCommand } from "../../../earlier/command";
import type earlierSite from "../../../earlier/site";

const address = "https://raga.example";
const { oldest, newest } = acceptedFormats;
/** Every number that the Runtime still works with, as `scripts/build-earlier.ts` has kept it. */
const formats = Array.from({ length: newest - oldest + 1 }, (_, index) => oldest + index);

/** Today's Runtime with a site and a command that were built when these numbers were new. */
async function openEarlier(format: number) {
  const site: typeof earlierSite = (await import(`../../../earlier/built/site-${format}.js`))
    .default;
  const command: { openCommand: typeof openCommand } = await import(
    `../../../earlier/built/command-${commandVersion}.js`
  );
  const runtime = await startLocalRuntime({
    worker: await runtimeWorker(),
    address,
    site: (request) => site.fetch(request, bindings, fromPakshi),
  });
  onTestFinished(() => runtime.stop());
  const bindings = { PAKSHI: { fetch: runtime.ask } };
  const visit = async (path: string) => {
    const response = await site.fetch(new Request(address + path), bindings);
    return JSON.parse(await response.text());
  };
  const definition = await site.fetch(
    new Request(`${address}/pakshi/definition`),
    bindings,
    fromPakshi,
  );
  return {
    runtime,
    visit,
    // SAFETY: The site writes its definition there.
    definition: (await definition.json()) as SiteDefinition,
    ...command.openCommand({ url: runtime.url, key: await runtime.deployerKey() }),
  };
}

it.each(formats)(
  "goes on with a site of format %i, and with a command of the version that is promised",
  async (format) => {
    const { runtime, visit, definition, ...command } = await openEarlier(format);
    expect(await command.deploy(definition)).toMatchObject({
      accepts: { oldest },
      left: { values: [] },
      live: 1,
    });

    const concert = {
      title: "Dawn ragas",
      slug: "dawn-ragas",
      starts: { $date: "2030-01-05T00:30:00.000Z" },
      price: { $money: [50_000, "INR"] },
      places: 4,
    };
    const dusk = { ...concert, slug: "dusk", starts: { $date: "2030-01-05T12:30:00.000Z" } };
    expect(await command.import("concerts", [concert, dusk])).toEqual({
      problems: [],
      saved: [null, null],
      published: [null, null],
    });
    const [dawn] = await visit("/");
    expect(dawn).toMatchObject({ title: "Dawn ragas", price: "₹500", about: null, left: 4 });

    const book = (people: number, name: string) =>
      visit(
        `/book?${new URLSearchParams({ concert: dawn.id, people: String(people), name, email: `${name}@home.example` }).toString()}`,
      );
    const { url } = await book(3, "asha");
    await runtime.pay(url, "paid");
    await runtime.settle();
    // The Runtime told the site, whose handler has saved it.
    expect(await visit("/guests")).toEqual([
      { name: "asha", people: 3, isPaid: true, concert: "Dawn ragas" },
    ]);
    expect(await book(2, "ravi")).toMatchObject({ problem: "full" });
    expect(await book(1, "asha")).toMatchObject({ problem: "duplicate" });
    expect(await visit("/me")).toBeNull();

    expect(await command.lookBeforeBackup()).toMatchObject({ unfinished: null, files: [] });
    expect(await command.linkForAccount("asha@home.example")).toMatchObject({
      url: expect.stringContaining(address),
    });
  },
);
