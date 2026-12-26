import { cloudflarePrinter, Printer, PrintFailed } from "@repo/invoices/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Bound } from "./bindings.ts";

const notConnected = Layer.succeed(Printer, {
  print: () =>
    Effect.fail(
      new PrintFailed({ message: "This Runtime can't make PDFs yet. Deploy the site again." }),
    ),
});

/** What makes PDFs on a deployed site. */
export const printer = ({ BROWSER }: Bound) =>
  BROWSER ? cloudflarePrinter(BROWSER) : notConnected;
