import { chooseLanguage, type Said, write } from "@repo/definition/texts";
import { saidAt } from "@repo/fields";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { DataInput } from "../contract/index.ts";
import { forVisitors } from "../texts/index.ts";

const byCode = {
  duplicate: "refused.duplicate",
  condition: "refused.condition",
  out_of_range: "refused.range",
  full: "refused.full",
  not_found: "refused.notFound",
  in_use: "refused.inUse",
  too_many: "refused.tooMany",
  sign_in: "refused.signIn",
  cannot_pay: "refused.cannotPay",
  check_again: "refused.checkAgain",
  waited_too_long: "refused.tooLate",
} as const;
const isKnown = (code: string): code is keyof typeof byCode => Object.hasOwn(byCode, code);

/** Some refusals speak to staff, and a visitor can't do anything with what those say. */
const isForVisitors = (said: Said | undefined): said is Said =>
  Array.isArray(said)
    ? said.every(isForVisitors)
    : said instanceof Object && "key" in said && !said.key.includes(".staff.");

const nameIn = (path: string) => path.split(".")[0] ?? path;

/** Puts a refusal into the visitor's words and language. */
export const sayWhy = Effect.fn("data.say_why")(function* ({
  code,
  says,
  problems,
  fields,
  inputs,
  id,
  reads,
}: DataInput<"data.say_why">) {
  const { definition } = (yield* Call).release;
  const reader = chooseLanguage(reads, definition);
  const say = forVisitors.in(reader);
  const isInput = (name: string) => inputs.includes(name);
  /** The site's code filled these in, so the visitor has no place to read about them. */
  const others = problems.filter(({ path }) => !isInput(nameIn(path)));

  const message = () => {
    if (code === "failed") return say("refused.failed", { id });
    if (others.length)
      return write({ lines: others.map(({ label, says: why }) => saidAt(label, why)) }, reader);
    if (problems.length) return say("form.check");
    if (isForVisitors(says)) return write(says, reader);
    return say(isKnown(code) ? byCode[code] : "refused.invalid");
  };
  const said = message();
  const atInputs = [...Map.groupBy(problems, ({ path }) => path)]
    .filter(([path]) => isInput(nameIn(path)))
    .map(([path, all]): [string, string] => [
      path,
      write(
        all.map((problem) => problem.says),
        reader,
      ),
    ]);
  const together = problems.length ? [] : fields.filter(isInput);
  return {
    message: said,
    fields: Object.fromEntries([...atInputs, ...together.map((name) => [name, said])]),
  };
});
