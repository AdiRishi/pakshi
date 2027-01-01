import type { PressedBy } from "@repo/definition";
import { handlerName, type Json, openAudience } from "@repo/definition/wire";
import type { EmailSource } from "@repo/email";
import { textOf } from "@repo/fields";
import { decodeInput } from "@repo/module/contract";
import {
  Call,
  type Database,
  letOthersIn,
  onlyRefusals,
  Refusal,
  releaseIdentity,
  Site,
  type Staff,
  staffRefusal,
} from "@repo/module/runtime";
import { actionInitiator } from "@repo/staff/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { data, type Row } from "../contract/index.ts";
import { type AudienceReader, listForAudience } from "../reading/audience.ts";
import { forStaff } from "../texts/staff/index.ts";
import { audienceInput, checkAudienceReferences } from "./audience-input.ts";

interface Selection extends AudienceReader {
  readonly checkSession: Effect.Effect<void, Refusal, Database>;
  readonly pressedBy: PressedBy;
  readonly input: Row;
  readonly release: NonNullable<Effect.Success<ReturnType<typeof releaseIdentity>>>;
  readonly accessRevision: string | undefined;
}

/** A site can call back into the same Runtime only while its selector runs. */
export class AudienceSelections extends Context.Service<
  AudienceSelections,
  Map<string, Selection>
>()("@repo/data/AudienceSelections") {
  static readonly layer = Layer.sync(AudienceSelections, () => new Map());
}

const denied = () =>
  new Refusal({ code: "not_allowed", message: "This audience selection is no longer available." });

const currentAccess = Effect.fnUntraced(function* (staff: Staff) {
  const member = yield* actionInitiator(staff.id);
  if (
    member.role !== staff.role ||
    !Equal.equals(member.permissions, staff.permissions) ||
    !Equal.equals(member.assignments, staff.assignments)
  )
    return yield* denied();
  return member.accessRevision;
});

const checkCurrent = Effect.fnUntraced(function* (active: Selection) {
  yield* active.checkSession;
  if (
    (yield* currentAccess(active.staff)) !== active.accessRevision ||
    !Equal.equals(active.release, yield* releaseIdentity("live"))
  )
    return yield* denied();
  yield* checkAudienceReferences(active);
});

export const resumeAudience = Effect.gen(function* () {
  const call = yield* Call;
  const { release, pressedBy } = call;
  if (pressedBy?.selection === undefined) return yield* denied();
  const selections = yield* AudienceSelections;
  const active = selections.get(pressedBy.selection);
  if (
    !active ||
    !Equal.equals(pressedBy, active.pressedBy) ||
    active.release.number !== release.number
  )
    return yield* denied();
  yield* checkCurrent(active);
  if (!selections.has(pressedBy.selection)) return yield* denied();
  const { staff, audience, input, references } = active;
  return {
    staff,
    audience,
    input,
    references,
    call: Call.of({ ...call, actor: "business", staff: null, initiator: staff, onlyReads: true }),
  };
}).pipe(onlyRefusals);

const readList = decodeInput(data.operations.list.input);

/** A selector's list uses staff access even when an imported helper asks as the business. */
export const answerSelection = Effect.fnUntraced(function* (operation: string, payload: Json) {
  const selection = yield* resumeAudience;
  if (operation === "data.list") {
    const request = yield* readList(payload);
    const page = yield* listForAudience(request, selection).pipe(
      Effect.provideService(Call, selection.call),
      onlyRefusals,
    );
    yield* resumeAudience;
    return { ok: page };
  }
  const { staff, audience, input } = selection;
  if (operation !== openAudience)
    return yield* new Refusal({
      code: "not_allowed",
      message: `${operation} isn't available while selecting an email audience.`,
    });
  if (typeof payload !== "string") return yield* denied();
  if (!payload.startsWith(handlerName("audience", ""))) return { ok: null };
  if (payload !== handlerName("audience", audience.name)) return yield* denied();
  return { ok: { email: staff.email, input } };
});

interface SelectedRow {
  readonly source: EmailSource;
  readonly value: Json | undefined;
}

export type AudienceSelection =
  | { readonly kind: "custom"; readonly recipients: unknown }
  | {
      readonly kind: "collection";
      readonly to: "email" | "accountId";
      readonly rows: readonly SelectedRow[];
    };

const invalidAnswer = () => staffRefusal("invalid", forStaff.said("audience.failed"));
const readFilter = decodeInput(Schema.Struct({ where: Schema.JsonObject }));
const readRecipients = decodeInput(Schema.Struct({ recipients: Schema.Array(Schema.Json) }));

/** The caller checks send rights and resolves the selected values before approval. */
export const prepareAudience = Effect.fnUntraced(function* (
  name: string,
  given: Json,
  checkSession: Selection["checkSession"],
) {
  const call = yield* Call;
  const { staff, release } = call;
  const audience = release.definition.handlers.audiences?.find((one) => one.name === name);
  if (!staff || staff.isLooking || call.onlyReads || !audience) return yield* denied();

  const live = yield* releaseIdentity("live");
  if (live?.number !== release.number) return yield* denied();
  const accessRevision = yield* currentAccess(staff);
  const { input, references, source } = yield* audienceInput(staff, audience, given);
  const id = crypto.randomUUID();
  const pressedBy: PressedBy = {
    id: staff.id,
    name: staff.name,
    permissions: staff.permissions,
    hasAuthenticator: staff.hasAuthenticator,
    passedSecondStep: false,
    button: null,
    press: id,
    selection: id,
  };
  const selection = {
    checkSession,
    staff,
    pressedBy,
    audience,
    input,
    references,
    release: live,
    accessRevision,
  };
  return {
    staff,
    live,
    check: checkCurrent(selection).pipe(onlyRefusals),
    select: selectAudience(selection, source),
  };
});

const selectAudience = Effect.fnUntraced(function* (
  selection: Selection,
  source: Effect.Success<ReturnType<typeof audienceInput>>["source"],
) {
  const { audience, pressedBy } = selection;
  const id = pressedBy.press;
  const selections = yield* AudienceSelections;
  const site = yield* Site;
  const call = yield* Call;
  yield* checkCurrent(selection);
  const answer = yield* Effect.acquireUseRelease(
    Effect.sync(() => selections.set(id, selection)),
    () =>
      site.run(handlerName("audience", audience.name), {}).pipe(
        Effect.tap(() => resumeAudience),
        Effect.provideService(Call, { ...call, pressedBy, onlyReads: true }),
      ),
    () => Effect.sync(() => void selections.delete(id)),
  );
  if (audience.kind === "custom") {
    const { recipients } = yield* readRecipients(answer).pipe(Effect.mapError(invalidAnswer));
    return { kind: "custom", recipients } satisfies AudienceSelection;
  }

  const { where } = yield* readFilter(answer).pipe(Effect.mapError(invalidAnswer));
  const { collection, to } = audience;
  const destination = source?.fields.get(to);
  const account = to === "accountId" || destination?.field.kind === "account";
  const field = to === "accountId" ? to : destination?.key;
  if (field === undefined) return yield* denied();
  const rows: SelectedRow[] = [];
  let cursor: string | null = null;
  do {
    const page: Effect.Success<ReturnType<typeof listForAudience>> = yield* listForAudience(
      {
        collection,
        where,
        cursor,
        language: null,
        include: [],
        orderBy: [],
        withPrivate: false,
        limit: 250,
        isAll: true,
      },
      selection,
    ).pipe(
      Effect.catchIf(
        (failure) => failure._tag === "Refusal" && failure.code === "invalid",
        invalidAnswer,
      ),
    );
    if (page.nextCursor !== null) yield* letOthersIn;
    yield* checkCurrent(selection);
    for (const row of page.items)
      rows.push({ value: row[to], source: { collection, id: textOf(row["id"]), field } });
    cursor = page.nextCursor;
  } while (cursor !== null);
  return {
    kind: "collection",
    to: account ? "accountId" : "email",
    rows,
  } satisfies AudienceSelection;
});
