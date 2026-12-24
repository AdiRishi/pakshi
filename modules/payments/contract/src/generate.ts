import { Offer, OfferTax } from "@repo/checkout";
import { writeDeclarations } from "@repo/contract-generator";

import * as shop from "./index.ts";

await writeDeclarations("dist/site.d.ts", { Offer, OfferTax, ...shop });
