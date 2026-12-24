import { writeDeclarations } from "@repo/contract-generator";

import * as subscriptions from "./index.ts";

await writeDeclarations("dist/site.d.ts", subscriptions);
