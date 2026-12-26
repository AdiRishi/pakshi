import type { Context } from "../calling/context.ts";
import { isRefusal } from "../refusal.ts";
import { tellFailure } from "../worker/log.ts";
import { refusedByPakshi } from "./stopped.ts";

const withNumber = ({ work }: Context) =>
  new Error(`This page couldn't be shown. The number for the log is ${work.request}.`);

/**
 * Writes what broke in a query into the log, and gives an error in its place that can go to a browser.
 * The page shows it, in its HTML too, and the site's own errors can say anything: an address with a
 * password, or the answer of another service. A refusal keeps its code, its fields and its sentence for
 * visitors.
 */
export async function hideFailure<Thrown>(
  context: Context,
  name: string | undefined,
  thrown: Thrown,
) {
  const { work } = context;
  const facts = name === undefined ? {} : { handler: `query:${name}` };
  tellFailure("A query failed", work, facts, thrown, isRefusal(thrown) ? "warn" : "error");
  const said = isRefusal(thrown)
    ? await refusedByPakshi(context, thrown, {}, []).catch(() => null)
    : null;
  const hidden = said
    ? Object.assign(new Error(said.message), { code: said.code, fields: said.fields })
    : withNumber(context);
  // The page fails with it, and there is a line for the cause already.
  work.told.add(hidden);
  return hidden;
}
