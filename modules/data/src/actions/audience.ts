import type { Handlers, PressedBy } from "@repo/definition";
import { handlerName, type Json, openAudience } from "@repo/definition/wire";
import { decodeInput } from "@repo/module/contract";
import {
  Call,
  checkRights,
  onlyRefusals,
  Refusal,
  releaseIdentity,
  Site,
  type Staff,
} from "@repo/module/runtime";
import { actionInitiator } from "@repo/staff/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";

import { data, type Row } from "../contract/index.ts";
import { listForAudience } from "../reading/audience.ts";

interface Selection {
  readonly staff: Staff;
  readonly pressedBy: PressedBy;
  readonly audience: NonNullable<Handlers["audiences"]>[number];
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
  if (
    (yield* currentAccess(active.staff)) !== active.accessRevision ||
    !Equal.equals(active.release, yield* releaseIdentity("live")) ||
    !selections.has(pressedBy.selection)
  )
    return yield* denied();
  const { staff, audience, input } = active;
  return {
    staff,
    audience,
    input,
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

/** Run a selector with input already checked for this member. Its answer is still untrusted. */
export const selectAudience = Effect.fnUntraced(function* (name: string, input: Row) {
  const call = yield* Call;
  const { staff, release } = call;
  const audience = release.definition.handlers.audiences?.find((one) => one.name === name);
  if (!staff || staff.isLooking || call.onlyReads || !audience) return yield* denied();
  yield* checkRights(staff, audience.needs);
  const live = yield* releaseIdentity("live");
  if (live?.number !== release.number) return yield* denied();
  const accessRevision = yield* currentAccess(staff);
  const selections = yield* AudienceSelections;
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
  const site = yield* Site;
  return yield* Effect.acquireUseRelease(
    Effect.sync(() => {
      selections.set(id, {
        staff,
        pressedBy,
        audience,
        input,
        release: live,
        accessRevision,
      });
    }),
    () =>
      site.run(handlerName("audience", name), {}).pipe(
        Effect.tap(() => resumeAudience),
        Effect.provideService(Call, { ...call, pressedBy, onlyReads: true }),
      ),
    () => Effect.sync(() => void selections.delete(id)),
  );
});
