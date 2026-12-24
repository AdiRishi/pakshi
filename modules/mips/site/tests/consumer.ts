import { mips } from "@pakshi/mips";
import { defineSite } from "pakshi";

export default defineSite({
  modules: { mips: mips({ currencies: ["MUR"], orderAmountUnit: "major" }) },
});

// @ts-expect-error mIPS does not take this currency.
export const refused = mips({ currencies: ["INR"], orderAmountUnit: "major" });
