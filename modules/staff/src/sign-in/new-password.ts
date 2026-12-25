import { newSecret } from "@repo/definition/values";
import { Email } from "@repo/email";
import {
  Call,
  Database,
  hash,
  Limits,
  networkOf,
  staffRefusal,
  type Limit,
} from "@repo/module/runtime";
import { hashPassword } from "better-auth/crypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { Browser } from "../browser/browser.ts";
import { copiedPasswordLinkLasts, emailedPasswordLinkLasts, linkIsOver, linkTo } from "./links.ts";
import { checkNewPassword, replacePassword } from "./password.ts";
import { signInWithPassword } from "./sign-in.ts";

/** Makes a link with which somebody chooses a new password. Earlier links go on working. */
export const addPasswordLink = Effect.fnUntraced(function* (
  origin: string,
  userId: string,
  lasts: number,
) {
  const { sql } = yield* Database;
  const token = newSecret();
  const expiresAt = (yield* Clock.currentTimeMillis) + lasts;
  yield* sql`INSERT INTO staff_password_links (token_hash, user_id, expires_at)
    VALUES (${yield* hash(token)}, ${userId}, ${expiresAt})`;
  return { url: linkTo(origin, "new-password", token), expiresAt };
});

const mayAsk = Effect.fnUntraced(function* (limit: Limit) {
  return yield* (yield* Limits).take([limit]);
}, Effect.orDie);

const findMember = SqlSchema.findOneOption({
  Request: Schema.String,
  Result: Schema.Struct({ id: Schema.String }),
  execute: (email) =>
    Effect.flatMap(Database, ({ sql }) => sql`SELECT id FROM staff_users WHERE email = ${email}`),
});

const sendPasswordLink = Effect.fnUntraced(function* (email: string) {
  const { origin, language } = yield* Browser;
  const { definition } = (yield* Call).release;
  const member = yield* findMember(email);
  if (Option.isNone(member)) return;
  // Three an hour. Somebody who asks for more already has a link that works, so this keeps nobody
  // out, and it keeps a stranger from filling their inbox.
  if (!(yield* mayAsk({ name: ["staff", "password link", email], most: 3, minutes: 60 }))) return;
  const { url, expiresAt } = yield* addPasswordLink(
    origin,
    member.value.id,
    emailedPasswordLinkLasts,
  );
  yield* (yield* Email).sendToStaff({
    to: email,
    texts: {
      en: {
        subject: `Choose a new password for ${definition.name}`,
        text: `Somebody asked for a new password for your account at ${definition.name}. If it was you, choose one here within an hour:\n\n${url}\n\nIf it wasn't you, you can ignore this email. Your password stays as it is.`,
      },
      fr: {
        subject: `Choisissez un nouveau mot de passe pour ${definition.name}`,
        text: `Quelqu'un a demandé un nouveau mot de passe pour votre compte chez ${definition.name}. Si c'était vous, choisissez-en un ici dans l'heure :\n\n${url}\n\nSi ce n'était pas vous, vous pouvez ignorer cet e-mail. Votre mot de passe ne change pas.`,
      },
    },
    otherwise: language,
    secret: { until: expiresAt },
  });
});

/**
 * Everything that depends on the address happens after the answer. So neither the answer nor the
 * time that it takes says whether the address belongs to anybody.
 */
export const forgotPassword = Effect.fn("sign_in.forgot_password")(function* (input: {
  readonly email: string;
}) {
  const call = yield* Call;
  if (!call.release.definition.email)
    return yield* staffRefusal("invalid", {
      en: "This site doesn't send emails. Ask an owner of the site for a link to choose a new password.",
      fr: "Ce site n'envoie pas d'e-mails. Demandez à un propriétaire du site un lien pour choisir un nouveau mot de passe.",
    });
  const { address } = yield* Browser;
  const network = ["staff", "password links", networkOf(address)];
  if (!(yield* mayAsk({ name: network, most: 20, minutes: 60 })))
    return yield* staffRefusal("too_many", {
      en: "There were too many requests. Wait an hour and try again.",
      fr: "Il y a eu trop de demandes. Attendez une heure, puis réessayez.",
    });
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof sendPasswordLink>>>();
  call.after(
    sendPasswordLink(input.email.trim().toLowerCase()).pipe(
      Effect.catchCause((cause) => Effect.logError("A password link was not sent", cause)),
      Effect.provide(services),
    ),
  );
  return null;
});

const findLink = SqlSchema.findOneOption({
  Request: Schema.Struct({ tokenHash: Schema.String, now: Schema.Int }),
  Result: Schema.Struct({ id: Schema.String, email: Schema.String }),
  execute: ({ tokenHash, now }) =>
    Effect.flatMap(
      Database,
      ({ sql }) => sql`SELECT staff_users.id, email FROM staff_password_links
        JOIN staff_users ON staff_users.id = user_id
        WHERE token_hash = ${tokenHash} AND expires_at > ${now}`,
    ),
});

const openLink = Effect.fnUntraced(function* (token: string) {
  const tokenHash = yield* hash(token);
  const found = yield* findLink({ tokenHash, now: yield* Clock.currentTimeMillis }).pipe(
    Effect.orDie,
  );
  if (Option.isNone(found)) return yield* linkIsOver();
  return { tokenHash, ...found.value };
});

export const readPasswordLink = Effect.fnUntraced(function* ({
  token,
}: {
  readonly token: string;
}) {
  const { email } = yield* openLink(token);
  return { email };
});

/** Uses the link up, and signs in with the new password. Whoever has an app still needs a code. */
export const setPassword = Effect.fn("sign_in.set_password")(function* ({
  token,
  password,
}: {
  readonly token: string;
  readonly password: string;
}) {
  const { sql, batch, guard } = yield* Database;
  yield* checkNewPassword(password);
  const { tokenHash, id, email } = yield* openLink(token);
  const statements = yield* replacePassword(
    id,
    yield* Effect.promise(() => hashPassword(password)),
    null,
  );
  yield* batch([
    // First, because the statements delete the link.
    guard(
      "staff_password_link",
      sql`SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM staff_password_links WHERE token_hash = ${tokenHash})`,
    ),
    ...statements,
  ]).pipe(Effect.catchTags({ RuleBroken: linkIsOver, SqlError: Effect.die }));
  return yield* signInWithPassword(email, password);
});

/** For an owner, on a site that can't send the link itself. */
export const linkForColleague = Effect.fn("staff.make_password_link")(function* ({
  id,
}: {
  readonly id: string;
}) {
  const { release, staff } = yield* Call;
  const { sql } = yield* Database;
  if (release.definition.email)
    return yield* staffRefusal("invalid", {
      en: "This site sends emails. Your colleague can ask for a new password on the sign-in page.",
      fr: "Ce site envoie des e-mails. Votre collègue peut demander un nouveau mot de passe sur la page de connexion.",
    });
  // Else somebody who finds a computer that is still signed in could take the account for good.
  if (staff?.id === id)
    return yield* staffRefusal("invalid", {
      en: "Change your own password in your settings.",
      fr: "Changez votre propre mot de passe dans vos réglages.",
    });
  const [found] = yield* sql`SELECT id FROM staff_users WHERE id = ${id}`.pipe(Effect.orDie);
  if (!found)
    return yield* staffRefusal("not_found", {
      en: "This person isn't on the team any more.",
      fr: "Cette personne ne fait plus partie de l'équipe.",
    });
  const { origin } = yield* Browser;
  return yield* addPasswordLink(origin, id, copiedPasswordLinkLasts).pipe(Effect.orDie);
});
