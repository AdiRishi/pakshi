import { readerOf } from "@repo/definition/texts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Email } from "./email.ts";
import { plainText } from "./writing/plain-text.ts";
import { writeEmail } from "./writing/write.ts";

/** What a test sees of an email. */
export interface Written {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly once: string | undefined;
}

/** For the tests of a module that sends emails: `keep` gets each one, and nothing is saved or sent. */
export const pretendEmail = (keep: (email: Written) => void) =>
  Layer.succeed(Email, {
    send: ({ to, subject, parts, once }) =>
      Effect.sync(() => keep({ to, subject, text: plainText(parts), once })),
    tell: (kind, facts, { to, reader, once }) =>
      Effect.sync(() => {
        const { subject, parts } = writeEmail(kind, kind.write(facts, reader), reader);
        keep({ to, subject, text: plainText(parts), once });
      }),
    tellStaff: (kind, factsFor, { to, once }) =>
      Effect.sync(() => {
        const reader = readerOf("en", {});
        const facts = factsFor({ email: to, language: "en", permissions: null });
        const { subject, parts } = writeEmail(kind, kind.write(facts, reader), reader);
        keep({ to, subject, text: plainText(parts), once });
      }),
  });
