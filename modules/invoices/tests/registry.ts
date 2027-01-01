import type { SiteDefinition } from "@repo/definition";
import * as Schema from "effect/Schema";

import { type Document, type InvoiceAnswer, invoices } from "../src/contract/index.ts";
import { definition, openSite } from "./site.ts";

export const filingSite = {
  ...definition,
  payments: {
    currencies: { INR: "razorpay" },
    invoiceProvider: {
      id: "registry",
      title: "Registry",
      secrets: { REGISTRY_KEY: "Use the filing key." },
    },
  },
} satisfies SiteDefinition;

const read = Schema.decodeUnknownSync(
  Schema.Struct({
    handler: Schema.Literal("provider:invoice.registry"),
    input: Schema.Struct({
      secrets: Schema.Struct({ REGISTRY_KEY: Schema.Literal("sample") }),
      request: Schema.Struct({
        submission: Schema.String,
        document: Schema.optionalKey(invoices.operations.get.output.fields.document),
      }),
    }),
  }),
);

export async function withRegistry(
  answer: (submission: string, document: Document | undefined) => InvoiceAnswer,
) {
  const settings = { REGISTRY_KEY: "sample", OTHER_KEY: "unrelated" };
  const site = await openSite({
    definition: filingSite,
    settings,
    send: async (request) => {
      const { input } = read(await request.json());
      return Response.json({ ok: answer(input.request.submission, input.request.document) });
    },
  });
  return { ...site, settings };
}
