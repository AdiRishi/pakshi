import { razorpay } from "@pakshi/razorpay";
import { defineSite } from "pakshi";

export default defineSite({ modules: { razorpay: razorpay({ currencies: ["INR"] }) } });

// @ts-expect-error A provider needs at least one currency.
export const refused = razorpay({ currencies: [] });
