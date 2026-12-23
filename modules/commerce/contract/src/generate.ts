import { writeDeclarations } from "@repo/contract-generator";

import * as commerce from "./index.ts";

await writeDeclarations("dist/site.d.ts", commerce);
