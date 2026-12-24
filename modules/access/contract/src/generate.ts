import { writeDeclarations } from "@repo/contract-generator";

import * as access from "./schemas.ts";

await writeDeclarations("dist/site.d.ts", access);
