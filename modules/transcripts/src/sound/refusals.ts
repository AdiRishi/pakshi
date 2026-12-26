import type { Said } from "@repo/definition/texts";
import { staffRefusal } from "@repo/module/runtime";

import { forStaff } from "../texts/staff/index.ts";

const again = forStaff.said("sound.exportAgain");
const because = (why: Said) => staffRefusal("invalid", [why, again]);

export const gone = () => staffRefusal("not_found", forStaff.said("sound.gone"));

/** The file is damaged, or it isn't what it says. */
export const cantRead = () => because(forStaff.said("sound.damaged"));

export const notComplete = () => staffRefusal("invalid", forStaff.said("sound.cutOff"));

export const noSound = () => staffRefusal("invalid", forStaff.said("sound.none"));

export const tooLong = () => staffRefusal("invalid", forStaff.said("sound.aDay"));

/** For a file that the model would have to hear in one go. `why` says what stops Pakshi from cutting it. */
export const tooLargeAtOnce = (why: Said) => because([why, forStaff.said("sound.tooLarge")]);
