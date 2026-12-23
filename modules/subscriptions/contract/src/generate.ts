import { writeDeclarations } from "@repo/contract-generator";

import { Membership } from "./index.ts";

await writeDeclarations("dist/site.d.ts", { Membership });
