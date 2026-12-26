import { staffTexts } from "@repo/definition/texts";

import { en } from "./en.ts";
import { fr } from "./fr.ts";

/** For the bar on a preview, which only staff see. */
export const forStaff = staffTexts("preview.staff", { en, fr });
