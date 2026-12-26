import { visitorTexts } from "@repo/definition/texts";

import { ar } from "./ar.ts";
import { en } from "./en.ts";
import { fr } from "./fr.ts";
import { hi } from "./hi.ts";
import { mfe } from "./mfe.ts";

export const forVisitors = visitorTexts("addresses", { en, fr, hi, mfe, ar });
