import { type Needs, permissionsIn } from "@repo/definition";
import { write } from "@repo/definition/texts";
import { type Json, withoutAmounts } from "@repo/definition/wire";
import { collectionIn, neededFor, permissionsOf } from "@repo/module/contract";
import {
  activityAt,
  answering,
  answerRefusal,
  dispatcherOf,
  isReading,
  ManyAsked,
  manyOf,
  messageReader,
  type RunnableOperation,
  staffNeedsOf,
  type Answer,
} from "@repo/module/host";
import {
  asStaff,
  Call,
  checkNeeds,
  mayDo,
  type Module,
  forReader,
  onlyRefusals,
  readerFor,
  Refusal,
  releaseIdentity,
  seesAmounts,
  staffReader,
  staffRefusal,
} from "@repo/module/runtime";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { countAttempt } from "./browser/attempts.ts";
import { Browser, Browsers } from "./browser/browser.ts";
import { ownOperations, signInOperations, viewOperations } from "./calls.ts";
import { ownerRole } from "./contract/role.ts";
import { doMany } from "./many/many.ts";
import { hadCode, rememberCode } from "./many/work.ts";
import { ModuleAction, moduleAction } from "./module-action.ts";
import { checkCode } from "./sign-in/codes.ts";
import { askForKeys, mostWithPassword, type WantedKey } from "./sign-in/made-keys.ts";
import { keysForMember, keysForSignIn } from "./sign-in/wanted-keys.ts";
import { checkDelivery, lookAs, Member, readMember, staffOf } from "./team/member.ts";
import { ReviewRuntime } from "./team/review.ts";
import { UsageReader, type ReadUsage } from "./team/usage.ts";
import { forStaff } from "./texts/staff/index.ts";
import { Doors } from "./views/doors.ts";
import { viewThing } from "./views/thing.ts";

const Message = Schema.Struct({
  call: Schema.String,
  input: Schema.Json,
  page: Schema.optionalKey(Schema.String),
  action: Schema.optionalKey(ModuleAction),
  /** From their authenticator app, for something that asks for one each time. */
  code: Schema.optionalKey(Schema.String),
  /** Does it to many, a few with each request. The answer is then a `ManyDone`. */
  many: Schema.optionalKey(ManyAsked),
});
const readMessage = messageReader(Message);
/** Of somebody whom nobody knows yet, who must not make the Runtime hold much. */
const readShortMessage = messageReader(Message, { most: mostWithPassword });
const readObject = Schema.decodeUnknownOption(Schema.JsonObject);

const answerJson = (answer: Answer, cookies: readonly string[]) =>
  HttpServerResponse.raw(
    Response.json(answer, {
      headers: [
        ["Cache-Control", "no-store"],
        ...cookies.map((cookie): [string, string] => ["Set-Cookie", cookie]),
      ],
    }),
  );

/** The Worker in front has work to do first, and then the same request comes again. */
class KeysWanted extends Data.TaggedError("KeysWanted")<{
  readonly wanted: readonly WantedKey[];
}> {}

/** Goes on once the Worker in front has made the keys of the passwords in a request. */
const awaitKeys = Effect.fnUntraced(function* (wanted: readonly WantedKey[]) {
  const { madeKeys } = yield* Browser;
  if (wanted.length === 0 || madeKeys?.length) return;
  if (madeKeys) return yield* new KeysWanted({ wanted });
  // Nobody would make them, and the question would tell a stranger the salts. It happens after an
  // update, while an older Worker is in front, and to whoever writes the address in another way.
  yield* onlyRefusals(countAttempt(null));
  return yield* staffRefusal("invalid", forStaff.said("isUpdating"));
});

/** Does something for the browser that sends this request. The Runtime knows that Studio asked. */
const forBrowser = <E, R>(work: Effect.Effect<Answer, E | Refusal | KeysWanted, R>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest).pipe(
      Effect.orDie,
    );
    const browser = (yield* Browsers).open(request);
    const answer = yield* work.pipe(
      Effect.catchIf(Schema.is(Refusal), answerRefusal),
      Effect.catchIf(
        (error) => error instanceof KeysWanted,
        (wanted) => Effect.succeed(wanted),
      ),
      Effect.provideService(Browser, browser),
    );
    if (answer instanceof KeysWanted) return HttpServerResponse.raw(askForKeys(answer.wanted));
    const reader = yield* readerFor(browser.language);
    const inTheirs = "refused" in answer ? { refused: forReader(answer.refused, reader) } : answer;
    return answerJson(inTheirs, browser.newCookies());
  });

/** What a browser can ask before anybody has signed in. */
export const answerSignIn = (() => {
  const { answer } = dispatcherOf([], signInOperations);
  return forBrowser(
    Effect.gen(function* () {
      const { call, input } = (yield* readShortMessage).message;
      yield* awaitKeys(yield* onlyRefusals(keysForSignIn(call, input)));
      return yield* answer(call, input);
    }),
  );
})();

const signedInMember = Effect.gen(function* () {
  const member = yield* readMember;
  if (!member) return yield* staffRefusal("signed_out", forStaff.said("signInFirst"));
  const { asRole } = yield* Browser;
  return asRole === null ? member : yield* lookAs(member, asRole);
});

const ofOwnAccount = new Set(ownOperations.map(({ name }) => name));
/** Refuses whoever has to connect an authenticator app first. That is all that they can do. */
const checkConnected = Effect.fnUntraced(function* ({ mustConnect }: Member["Service"]) {
  if (mustConnect)
    return yield* staffRefusal("second_step", forStaff.said("app.required"), { fields: ["app"] });
});

const onlyLooks = ({ role }: Member["Service"]) =>
  staffRefusal("not_allowed", forStaff.said("looking.changesNothing", { role: role.label }));

/** Answers a request of Studio that isn't a call, such as one part of an upload. Everybody may. */
export const answerSignedIn = <R>(work: Effect.Effect<Json, Refusal, Call | R>) =>
  forBrowser(
    Effect.gen(function* () {
      const member = yield* signedInMember;
      yield* checkConnected(member);
      if (member.isLooking) return yield* onlyLooks(member);
      const staff = staffOf(member, (yield* Browser).language);
      return yield* answering(work).pipe(
        Effect.provideService(Call, {
          ...(yield* Call),
          ...asStaff(staff),
        }),
      );
    }),
  );

const atTheDoor = [...ownOperations, ...viewOperations];
type OwnServices =
  (typeof atTheDoor)[number] extends RunnableOperation<infer Services> ? Services : never;

const scopedOperations = new Set([
  "records.list",
  "records.export",
  "records.open",
  "records.choices",
  "records.run_action",
  "records.create",
  "records.change",
  "records.delete",
  "records.bring_back",
]);

/** Only operations that select authorized rows may open a scoped collection. */
const checkCollection = Effect.fnUntraced(function* (operation: string, input: Json, needs: Needs) {
  const { definition } = (yield* Call).release;
  const known = permissionsIn(definition);
  if (!permissionsOf(needs).every((one) => known.has(one)))
    return yield* staffRefusal("not_found", forStaff.said("partGone"));
  const collection = definition.collections[collectionIn(input)];
  if (collection?.staffScope === undefined) return;
  const field = collection.fields[collection.staffScope];
  if (field?.kind === "reference" && scopedOperations.has(operation)) return field.to;
  return yield* staffRefusal("not_allowed", forStaff.said("partGone"));
});

/** Runs what staff ask of these modules for the member who is signed in, if they may do that. */
export const answerStaff = <Services, Version, Usage>(
  modules: readonly Module<Services>[],
  runtimeVersion: Effect.Effect<string, never, Version>,
  reviewRuntime: Effect.Effect<(release: number) => string | null, never, Version>,
  usage: Effect.Effect<ReadUsage | null, never, Usage>,
) => {
  const groups = modules.flatMap(({ staff }) => staff ?? []);
  const openToStaff = [
    ...modules.flatMap(({ operations }) => operations ?? []),
    ...atTheDoor,
  ].flatMap((one) => (one.about.who.staff ? [{ ...one, needed: one.about.who.staff }] : []));
  const { answer } = dispatcherOf<Services | OwnServices>(groups, openToStaff);
  const needs = new Map([
    ...openToStaff.map(({ name, needed }) => [name, needed] as const),
    ...groups.flatMap(({ requests }) =>
      [...requests].map(([tag, call]) => {
        const needed = staffNeedsOf(call);
        // It stops the Runtime from starting, so no call can be open by mistake.
        if (!needed) throw new Error(`The staff call ${tag} doesn't say what it needs.`);
        return [tag, needed] as const;
      }),
    ),
  ]);

  const actions = new Map(
    openToStaff.flatMap(({ name, review, needed }) =>
      review ? [[name, { review, needed }] as const] : [],
    ),
  );

  const reading = new Set([
    ...openToStaff.flatMap(({ name, about }) => (about.reads ? [name] : [])),
    ...groups.flatMap(({ requests }) =>
      [...requests].flatMap(([tag, call]) => (isReading(call) ? [tag] : [])),
    ),
  ]);

  const own: Module<Services | OwnServices> = {
    id: "staff",
    migrations: [],
    operations: atTheDoor,
    things: { view: viewThing },
  };
  const { around, nameOf } = activityAt<Services | OwnServices>("staff", [...modules, own]);
  const manys = new Map([
    ...openToStaff.map(({ name, about }) => [name, about.many] as const),
    ...groups.flatMap(({ requests }) =>
      [...requests].map(([tag, call]) => [tag, manyOf(call)] as const),
    ),
  ]);

  const lists = new Map(modules.flatMap(({ chooses = {} }) => Object.entries(chooses)));
  // It stops the Runtime from starting, so nobody finds out in Studio.
  for (const [name, many] of manys)
    if (many && !(needs.has(many.list) && lists.has(many.list)))
      throw new Error(`${name} is for what ${many.list} finds, and nobody can choose in that.`);

  const check = Effect.fnUntraced(function* (operation: string, input: Json) {
    const { staff } = yield* Call;
    const needed = needs.get(operation);
    if (!needed)
      return yield* new Refusal({ code: "invalid", message: `Staff can't ask ${operation}.` });
    const directory = Predicate.isObject(needed.can)
      ? yield* checkCollection(operation, input, neededFor(needed, input))
      : undefined;
    if (staff) yield* checkNeeds(staff, { operation, needs: needed, input }, directory);
    return directory;
  });

  /** What a list finds for a question, if they may ask it. */
  const choose = Effect.fnUntraced(function* (list: string, asked: Json) {
    const find = lists.get(list);
    if (!find)
      return yield* new Refusal({ code: "invalid", message: `Nobody can choose in ${list}.` });
    yield* check(list, asked);
    return yield* find(asked);
  });

  /** Does one thing, if they may. */
  const doOne = Effect.fnUntraced(function* (
    operation: string,
    input: Json,
    besides?: Parameters<typeof around>[3],
  ) {
    const call = yield* Call;
    yield* check(operation, input);
    const answered = yield* around(operation, input, answer(operation, input), besides);
    // Visits retains paid orders after a release stops taking payments.
    const showAmounts =
      operation === "visits.explore" ? mayDo(call.staff, "payments.read") : seesAmounts(call);
    return "ok" in answered && !showAmounts ? { ok: withoutAmounts(answered.ok) } : answered;
  });

  const doToMany = Effect.fnUntraced(function* (operation: string, sent: Json, asked: ManyAsked) {
    const reader = yield* staffReader;
    const { id: staffId } = yield* Member;
    const many = manys.get(operation);
    const input = readObject(sent);
    if (!many || Option.isNone(input))
      return yield* new Refusal({
        code: "invalid",
        message: `${operation} is only for one at a time.`,
      });
    return yield* doMany({
      ...asked,
      check: (known) => check(operation, known),
      operation,
      many,
      staffId,
      reader,
      input: input.value,
      choose: (list) => choose(many.list, list),
      doOne: (one, marks) => doOne(operation, one, { together: asked.id, marks }),
      nameOf: Effect.fnUntraced(function* (one) {
        const name = yield* onlyRefusals(nameOf(operation, one));
        return name === null ? null : write(name, reader);
      }),
    });
  });

  /** What the operations of the door itself ask about the others. */
  const doors = Effect.map(Effect.context<Services>(), (services) =>
    Doors.of({
      open: Effect.fnUntraced(function* ({ operation, collection }) {
        const needed = needs.get(operation);
        if (!needed || !lists.has(operation))
          return yield* new Refusal({ code: "invalid", message: `${operation} has no views.` });
        const input = collection === null ? {} : { collection };
        yield* check(operation, input);
        return permissionsOf(neededFor(needed, input))[0] ?? null;
      }),
      choose: (list, asked) => Effect.provideContext(choose(list, asked), services),
    }),
  );

  const run = Effect.fnUntraced(function* (message: typeof Message.Type, files: readonly File[]) {
    const { call, input, code, many, page: pageName, action } = message;
    const installed = actions.get(call);
    const member = yield* Member;
    if (pageName !== undefined && !action) {
      const { handlers, modules: added } = (yield* Call).release.definition;
      const page = handlers.pages?.find(({ name }) => name === pageName);
      const own = Object.values(added ?? {}).some(
        ({ id }) => pageName.startsWith(`${id}/`) && call.startsWith(`${id}.`),
      );
      const shared = call === "records.list" || call === "content.list" || call === "reports.run";
      if (!page || !mayDo(member, page.needs) || !reading.has(call) || many || (!shared && !own))
        return yield* staffRefusal("not_allowed", forStaff.said("partGone"));
    }
    if (!ofOwnAccount.has(call)) yield* checkConnected(member);
    const custom = call === "reports.run" || call === "reports.export" || call === "tiles.run";
    // Nested site calls authenticate the member, not the role being previewed.
    if (
      member.isLooking &&
      (!reading.has(call) ||
        call === "email.preview_audience" ||
        (custom && member.accessRevision !== undefined))
    )
      return yield* onlyLooks(member);
    // Without an app there is no code that could be right.
    const sent = member.hasAuthenticator ? code : undefined;
    // The next code comes only after half a minute, so one is enough for all of a piece of work.
    const wasProven = many !== undefined && (yield* onlyRefusals(hadCode(many.id, member)));
    const proves = sent !== undefined && !wasProven;
    if (proves) yield* onlyRefusals(checkCode(sent));
    const isProven = proves || wasProven;
    const staff = staffOf(member, (yield* Browser).language, isProven);
    const remember = many && proves ? rememberCode(many.id, member) : Effect.void;
    // Another window may wait for it, and the work itself may only begin now.
    yield* remember;
    const work = Effect.gen(function* () {
      if (action || installed) {
        if (!action || !installed || !pageName || many || files.length)
          return yield* staffRefusal("not_allowed", forStaff.said("partGone"));
        const result = yield* onlyRefusals(
          moduleAction(
            { page: pageName, call, input, action, ...installed },
            staff,
            yield* runtimeVersion,
          ),
        );
        if (result.ok) return { ok: result.ok };
        return yield* doOne(call, input, result);
      }
      const result = many
        ? yield* Effect.tap(doToMany(call, input, many), () => remember)
        : yield* doOne(call, input);
      if (call === "email.copy" || call === "email.source") {
        const current = yield* signedInMember;
        if (
          !Equal.equals(current, member) ||
          (yield* releaseIdentity("live"))?.number !== (yield* Call).release.number
        )
          return yield* staffRefusal("condition", forStaff.said("access.changed"));
      }
      // An action can change access itself. Its acknowledgement does not return the rows it read.
      const records =
        scopedOperations.has(call) && (reading.has(call) || member.accessRevision === undefined);
      if (
        custom ||
        records ||
        call === "find.everything" ||
        call === "studio.audience_choices" ||
        (call === "studio.open" && member.accessRevision !== undefined)
      )
        yield* checkDelivery(member);
      return result;
    });
    return yield* work.pipe(
      Effect.provideServiceEffect(Doors, doors),
      Effect.provideService(
        UsageReader,
        !member.isLooking && !member.mustConnect && member.role.id === ownerRole
          ? yield* usage
          : null,
      ),
      Effect.provideService(ReviewRuntime, member.isLooking ? null : yield* reviewRuntime),
      Effect.provideService(Call, { ...(yield* Call), ...asStaff(staff), files }),
    );
  });

  return forBrowser(
    Effect.gen(function* () {
      // Before the message is read, so that a stranger can't make the Runtime hold large files.
      const member = yield* signedInMember;
      const { message, files } = yield* readMessage;
      yield* awaitKeys(yield* keysForMember(member, message.call, message.input));
      return yield* run(message, files).pipe(Effect.provideService(Member, member));
    }),
  );
};
