import { writeDeclarations } from "@repo/contract-generator";

import * as orders from "./orders.ts";

await writeDeclarations("dist/site.d.ts", orders);
