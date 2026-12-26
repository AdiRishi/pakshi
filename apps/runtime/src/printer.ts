import { cloudflarePrinter, pretendPrinter, Printer, PrintFailed } from "@repo/invoices/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Bound } from "./bindings.ts";

const notConnected = Layer.succeed(Printer, {
  print: () =>
    Effect.fail(
      new PrintFailed({ message: "This Runtime can't make PDFs yet. Deploy the site again." }),
    ),
});

/** What makes PDFs. A computer has no browser of Cloudflare, and nothing leaves it. */
export const printer = ({ BROWSER, SIMULATED }: Bound) => {
  if (SIMULATED) return pretendPrinter;
  return BROWSER ? cloudflarePrinter(BROWSER) : notConnected;
};
