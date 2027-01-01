import type { InputOf } from "@repo/module/contract";
import {
  type Call,
  hash,
  lineFor,
  type Refusal,
  staffRefusal,
  transaction,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";

import { savedDocument } from "../changing/drafts.ts";
import { prepareDraft } from "../changing/draw.ts";
import type { ReadMedia } from "../changing/pictures.ts";
import { draftActivity } from "../changing/things.ts";
import type { email } from "../contract/index.ts";
import type { EmailDestination } from "../delivery/source.ts";
import { forStaff } from "../texts/staff/index.ts";
import { acceptApproved, acceptedCommunication } from "./dispatch.ts";

type Preview = InputOf<typeof email, "preview_audience">;
type Confirmation = InputOf<typeof email, "send_draft">;
type Reviewed = typeof email.operations.preview_audience.output.Type & {
  readonly destinations: readonly EmailDestination[];
};

export type ReviewAudience<Services> = (request: Preview | Confirmation) => Effect.Effect<
  {
    readonly binding: string;
    readonly check: Effect.Effect<void, Refusal, Services | Call>;
    readonly review: Effect.Effect<Reviewed, Refusal, Services | Call>;
  },
  Refusal,
  Services | Call
>;

export const previewAudience = <Services>(reviewAudience: ReviewAudience<Services>) =>
  Effect.fn("email.previewAudience")(function* (request: Preview) {
    yield* savedDocument(request);
    const { review, check } = yield* reviewAudience(request);
    const { counts, comparison } = yield* review;
    yield* transaction(Effect.andThen(savedDocument(request), check));
    return { counts, comparison };
  });

export const sendDraft = <Services>(
  reviewAudience: ReviewAudience<Services>,
  readMedia: ReadMedia<Services>,
) =>
  Effect.fn("email.sendDraft")(function* (request: Confirmation) {
    const { binding, review, check } = yield* reviewAudience(request);
    // A comparison alone must never reveal another reviewer's receipt.
    const approval = yield* hash("email.send_draft", binding, request.comparison);
    const receipt = Effect.andThen(check, acceptedCommunication(approval));
    const previous = yield* transaction(receipt);
    if (previous) return { communication: previous };

    const result = yield* Effect.result(Effect.andThen(savedDocument(request), review));
    return yield* transaction(
      Effect.gen(function* () {
        // Another request may have committed while this selector was waiting, even if it failed.
        const accepted = yield* receipt;
        if (accepted) return { communication: accepted };
        if (Result.isFailure(result)) return yield* result.failure;
        const reviewed = result.success;
        if (reviewed.comparison !== request.comparison)
          return yield* staffRefusal("condition", forStaff.said("audience.changed"));
        if (!reviewed.destinations.length)
          return yield* staffRefusal("condition", forStaff.said("audience.empty"));
        const draft = yield* prepareDraft(readMedia, request);
        const communication = yield* acceptApproved({
          comparison: approval,
          draft,
          destinations: reviewed.destinations,
        });
        const { statement } = yield* lineFor({
          operation: "email.send_draft",
          did: "email.staff.did.email.send_draft",
          thing: draftActivity(request.id),
        });
        yield* statement;
        return { communication };
      }),
    );
  });
