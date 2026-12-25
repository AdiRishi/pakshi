import type { SiteDefinition } from "@repo/definition";
import { expect, it } from "vitest";

import { openDeployer } from "../integration/deployer.ts";

const definition = (currencies: { readonly [currency: string]: string }): SiteDefinition => ({
  format: 1,
  name: "A site",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  email: { from: "hello@site.example" },
  payments: { currencies },
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
});

it("refuses a release until the keys of its payment provider are there", async () => {
  const { post } = await openDeployer();
  const prepare = async (currencies: { readonly [currency: string]: string }) => {
    const answer = await post("/deploy/prepare", JSON.stringify(definition(currencies)));
    return { status: answer.status, answer: await answer.json() };
  };
  // This Runtime has STRIPE_ACCOUNT, and no other key.
  expect(await prepare({ GBP: "stripe" })).toEqual({
    status: 422,
    answer: { refused: expect.stringMatching(/pakshi secret set STRIPE_SECRET_KEY$/u) },
  });
  expect(await prepare({ GBP: "strype" })).toEqual({
    status: 422,
    answer: { refused: expect.stringContaining("Use stripe, razorpay or mips.") },
  });
});
