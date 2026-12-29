import { authorError } from "./advice.ts";

/**
 * Makes a value throw where a text was meant, as in `${booking.link}`. Only the original does: the
 * property is hidden, so a copy or the browser gets a plain object.
 */
export function refuseText<Value extends object>(value: NoInfer<Value>, advice: string): Value {
  return Object.defineProperty(value, Symbol.toPrimitive, {
    value: () => {
      throw authorError(advice, new TypeError(advice));
    },
  });
}
