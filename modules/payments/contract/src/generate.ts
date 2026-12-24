import { writeDeclarations } from "@repo/contract-generator";

import * as payments from "./index.ts";

await writeDeclarations("dist/site.d.ts", payments);
