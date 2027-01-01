import { readerOf } from "@repo/definition/texts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { type Attachment, Email, type NewEmail } from "./email.ts";
import { plainText } from "./writing/plain-text.ts";
import { writeEmail } from "./writing/write.ts";

/** What a test sees of an email. */
export interface Written {
  readonly to: NewEmail["to"];
  readonly subject: string;
  readonly text: string;
  readonly once: string | undefined;
  /** The names of the files that hang on it. */
  readonly attached: readonly string[];
}

const namesOf = (attachments: readonly Attachment[] = []) => attachments.map(({ name }) => name);

/** For the tests of a module that sends emails: `keep` gets each one, and nothing is saved or sent. */
export const pretendEmail = (keep: (email: Written) => void) =>
  Layer.succeed(Email, {
    keepRecipient: () => [],
    forgetRecipients: () => [],
    forgetSources: () => [],
    queueApproved: ({ communication, draft, destinations }) =>
      Effect.sync(() => {
        for (const { email } of destinations)
          keep({
            to: email,
            subject: draft.subject,
            text: plainText(draft.parts),
            once: JSON.stringify([communication, email]),
            attached: [],
          });
      }),
    send: ({ to, subject, parts, once, attachments }) =>
      Effect.sync(() =>
        keep({
          to,
          subject,
          text: plainText(parts),
          once: typeof once === "object" ? once.key : once,
          attached: namesOf(attachments),
        }),
      ),
    tell: (kind, facts, { to, reader, once, attachments }) =>
      Effect.sync(() => {
        const { subject, parts } = writeEmail(kind, kind.write(facts, reader), reader);
        keep({ to, subject, text: plainText(parts), once, attached: namesOf(attachments) });
      }),
    tellStaff: (kind, factsFor, { to, once, attachments }) =>
      Effect.sync(() => {
        const reader = readerOf("en", {});
        const facts = factsFor({ email: to, language: "en", permissions: null });
        if (facts === null) return;
        const { subject, parts } = writeEmail(kind, kind.write(facts, reader), reader);
        keep({ to, subject, text: plainText(parts), once, attached: namesOf(attachments) });
      }),
  });
