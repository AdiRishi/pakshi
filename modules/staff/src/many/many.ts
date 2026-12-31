import type { Reader } from "@repo/definition/texts";
import type { Json, WireRefusal } from "@repo/definition/wire";
import type { Selection } from "@repo/module/contract";
import { type Answer, type Many, type ManyAsked, ManyDone } from "@repo/module/host";
import {
  type Chosen,
  forReader,
  letOthersIn,
  note,
  Refusal,
  staffRefusal,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Statement } from "effect/sql/Statement";

import { forStaff } from "../texts/staff/index.ts";
import {
  beginWork,
  findWork,
  inputFor,
  type Item,
  markDone,
  markRefused,
  nameRefused,
  nextItems,
  progressOf,
} from "./work.ts";

/** Studio shows how far the work is after each request. */
const atOnce = 20;
const besides = 4;
/** In milliseconds. After that, Studio asks for the rest and shows how far it is. */
const longEnough = 8000;

interface Input {
  readonly [name: string]: Json;
}

interface Doing<R> extends ManyAsked {
  readonly operation: string;
  readonly input: Input;
  readonly many: Many;
  readonly staffId: string;
  readonly reader: Reader;
  /** Refuses whoever may not do this at all. */
  readonly check: (input: Json) => Effect.Effect<string | undefined, Refusal, R>;
  /** What the list finds for a question, if this member of staff may ask it. */
  readonly choose: (asked: Json) => Effect.Effect<Chosen, Refusal, R>;
  /** Does it to one of them, with their rights. It saves the statements together with the change. */
  readonly doOne: (
    input: Json,
    marks: readonly Statement<object>[],
  ) => Effect.Effect<Answer, Refusal, R>;
  /** What one of them is called. */
  readonly nameOf: (input: Input) => Effect.Effect<string | null, Refusal, R>;
}

/** An ID or a version of one collection means nothing in another. */
const checkSame = Effect.fnUntraced(function* ({ list }: Selection, input: Input) {
  const other = Object.keys(input).find(
    (name) => name in list && JSON.stringify(list[name]) !== JSON.stringify(input[name]),
  );
  if (other !== undefined)
    return yield* new Refusal({
      code: "invalid",
      message: `The list has another ${other} than what is done to the chosen ones.`,
    });
});

const encodeDone = Schema.encodeSync(ManyDone);

/**
 * Begins a piece of work or does the next few of it. Each of them is asked for as if it were the
 * only one, so it has the same rights, the same rules and a line of its own in the log. One that is
 * refused doesn't stop the others.
 */
export const doMany = Effect.fnUntraced(function* <R>(doing: Doing<R>) {
  const { id, selection, operation, input, staffId, reader, check, choose } = doing;
  const find = Effect.map(findWork(id, staffId), (work) =>
    work?.operation === operation ? work : undefined,
  );
  let known = yield* find;
  // What was written down counts, and not what this request says.
  const directory = yield* check(known?.input ?? input);
  if (!known) {
    if (!selection) return yield* over();
    yield* checkSame(selection, input);
    const chosen = yield* choose(selection.list);
    const many =
      directory !== undefined && operation === "records.run_action"
        ? { ...doing.many, reads: true }
        : doing.many;
    yield* beginWork({ id, staffId, operation, input, selection, chosen, many });
    known = yield* find;
    // Somebody else has this ID, or it was for another operation.
    if (!known) return yield* over();
  } else if (!selection) {
    const stopped = yield* doNext({ ...doing, input: known.input }, directory !== undefined);
    if (stopped) return stopped;
  }
  // That one of them was refused doesn't refuse the request.
  yield* note({ code: undefined });
  return {
    ok: encodeDone(yield* progressOf(id, forStaff.in(reader)("many.notThere"))),
  } satisfies Answer;
});

const over = () => staffRefusal("not_found", forStaff.said("many.over"));

/**
 * Does the next few. If they need a code first, or if this person may not do it any more, nothing of
 * them is done, and it answers that.
 */
const doNext = Effect.fnUntraced(function* <R>(doing: Doing<R>, scoped: boolean) {
  const [first, ...others] = yield* nextItems(doing.id, atOnce);
  if (!first) return undefined;
  const by = crypto.randomUUID();
  // It is the same for all of them, so the first one says it for the others.
  const stopped = yield* doItem(doing, first, by, scoped);
  if (stopped) return stopped;
  const until = (yield* Clock.currentTimeMillis) + longEnough;
  const more = yield* Effect.forEach(
    others,
    Effect.fnUntraced(function* (item) {
      if ((yield* Clock.currentTimeMillis) > until) return undefined;
      yield* letOthersIn;
      return yield* doItem(doing, item, by, scoped);
    }),
    { concurrency: doing.many.inOrder ? 1 : besides },
  );
  return more.find((one) => one !== undefined);
});

/** Whether it is about the person, so that the others would be refused too. */
const stopsAll = ({ code, fields = [] }: WireRefusal, { takes = "id" }: Many) =>
  code === "second_step" || (code === "not_allowed" && !fields.includes(takes));

/** Does one of them and marks how it went. It gives the answer that has to stop the others. */
const doItem = Effect.fnUntraced(function* <R>(
  { input, many, reader, doOne, nameOf }: Doing<R>,
  item: Item,
  by: string,
  scoped: boolean,
) {
  const one = inputFor(item, input, many);
  const refuse = Effect.fnUntraced(function* (message: string, isHalfway = false) {
    // Progress can be read again after access changes. Neither a saved title nor a site's
    // refusal message can be shown safely then.
    if (scoped) {
      yield* markRefused(item, { by, message: forStaff.in(reader)("many.notThere"), isHalfway });
      return;
    }
    if (!(yield* markRefused(item, { by, message, isHalfway }))) return;
    const name = yield* nameOf(one);
    if (name !== null) yield* nameRefused(item, name);
  });
  if (!item.is_listed && !many.saysWhy) return yield* refuse(forStaff.in(reader)("many.notThere"));
  const answer = yield* doOne(one, yield* markDone(item, by));
  if ("ok" in answer) return undefined;
  if ("refused" in answer && stopsAll(answer.refused, many)) return answer;
  return yield* "refused" in answer
    ? refuse(forReader(answer.refused, reader).message)
    : refuse(forStaff.in(reader)("many.halfway"), true);
});
