import type { Refused } from "@repo/ui";

/** Why nothing was done, in words for whoever pressed. */
export class SaysNo extends Error {}

type Run<Input extends readonly unknown[], Value> = (...input: Input) => Promise<
  | { readonly ok: true; readonly value: Value }
  | {
      readonly ok: false;
      readonly message: string;
      readonly fields: { readonly [name: string]: string };
    }
>;

/** What an action gave. If it said no, a button or a question shows the sentence. */
export const orSay =
  <Input extends readonly unknown[], Value>(run: Run<Input, Value>) =>
  async (...input: Input) => {
    const answer = await run(...input);
    if (answer.ok) return answer.value;
    throw new SaysNo([answer.message, ...Object.values(answer.fields)].join(" "));
  };

interface SaidNo {
  readonly message: string;
  readonly fields: { readonly [name: string]: string };
}
/** The same for a form, which shows what is wrong beside each field. */
export const refusedForm = ({ message, fields }: SaidNo): Refused<Record<string, never>> =>
  Object.keys(fields).length > 0 ? { mistakes: fields } : { problem: message };

export const orRefuseForm =
  <Input extends readonly unknown[], Value>(run: Run<Input, Value>) =>
  async (...input: Input) => {
    const answer = await run(...input);
    return answer.ok ? undefined : refusedForm(answer);
  };
