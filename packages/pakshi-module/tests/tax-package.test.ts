import { expect, it } from "vitest";

import { runWithProvider } from "./support/packed-provider.ts";

it("loads a separately packed tax calculator into a shop", async () => {
  const output = await runWithProvider(
    "postcode.ts",
    "postcode-tax",
    `
    import { defineSite } from "pakshi";
    import { createSiteWorker } from "pakshi/worker";
    import { postcode } from "postcode-tax";
    const site = defineSite({
      name: "Wool", languages: ["en-GB"], timeZone: "Europe/London", data: {},
      email: { from: "hello@wool.example" }, payments: { currencies: { GBP: "stripe" } },
      shop: { deliverTo: ["GB"], taxProviders: [postcode] },
    });
    const worker = createSiteWorker({ site, handler: { fetch: () => new Response() } });
    const env = { PAKSHI: { fetch: async () => new Response() } };
    export async function selectCalculator() {
      const taxes = site.system.shop.taxes;
      const { countries, providers } = await taxes.providers();
      const current = countries.find(({ country }) => country === "GB");
      const calculator = providers.find(({ id }) => id === postcode.id);
      if (current && calculator?.state === "test")
        await taxes.setProvider({ country: "GB", provider: calculator.id, expected: current.provider });
    }
    async function ask(request: unknown, key: string) {
      const body = JSON.stringify({
        handler: "provider:tax.postcode", input: { request, secrets: { POSTCODE_KEY: key } },
        run: null, pressedBy: null,
      });
      const sent = new Request("https://wool.example/pakshi/handle", { method: "POST", body });
      return (await worker.fetch(sent, env, { from: "pakshi" })).json();
    }
    const results = [await ask(null, "sample"), await ask(null, "wrong")];
    for (const postcode of ["SW1A 1AA", "W1A 1AA"]) {
      const to = { line1: "1 Road", line2: "", city: "London", region: "", postcode, country: "GB" };
      const request = {
        seller: { place: to, taxNumber: "" }, on: "2027-03-10",
        ratesOf: { country: "GB", region: "" }, to, currency: "GBP",
        lines: [{ id: "goods", isGoods: true, quantity: 1, taxClass: null, code: null, amount: 12000, value: 12000 }],
      };
      results.push(await ask(request, "sample"));
    }
    const sale = {
      operation: "one", quote: "SW1A 1AA", number: "INV1", issuedOn: "2027-03-10", currency: "GBP",
      lines: [{ source: "jumper", quantity: 1, gross: 12000, net: 10000,
        taxes: [{ name: "VAT", rate: 200000, taxable: 10000, amount: 2000 }] }],
    };
    const lookup = { action: "lookup", input: { operation: sale.operation } };
    results.push(await ask(lookup, "sample"));
    results.push(await ask({ action: "record", input: sale }, "sample"));
    results.push(await ask(lookup, "sample"));
    const credit = { ...sale, operation: "two", number: "CN1", sale: "SW1A 1AA/INV1" };
    results.push(await ask({ action: "reverse", input: credit }, "sample"));
    results.push(await ask(lookup, "wrong"));
    console.log(JSON.stringify(results));
  `,
  );
  expect(JSON.parse(output)).toMatchObject([
    { ok: "test" },
    { ok: "refused" },
    { ok: { reference: "SW1A 1AA", total: 2000 } },
    { ok: { reference: "W1A 1AA", total: 1000 } },
    { ok: { absent: true } },
    { ok: { reference: "SW1A 1AA/INV1" } },
    { ok: { reference: "SW1A 1AA/INV1" } },
    { ok: { reference: "SW1A 1AA/INV1/12000" } },
    { ok: { refused: "Connection refused." } },
  ]);
}, 30_000);
