import { Email } from "@pakshi/email-service";
import {
  Caller,
  Database,
  defineModule,
  Environment,
  Invocation,
  operation,
  Secrets,
  staffOperation,
  Users,
  type InvocationServices,
  type RequestHandler,
} from "@pakshi/runtime";
import { AuthOptions, SiteUser, TwoStepChoice, VisitorChoice } from "@repo/auth-contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { accountExists, openAccounts, openDirectory, type Visitor } from "./accounts.js";
import { openEmailFailures } from "./email-failures.js";
import { openSignIn } from "./sign-in.js";
import { migrations, privateMigrations } from "./tables.js";
import { visitorPages } from "./visitor-pages.js";

const signInFor = Effect.fnUntraced(function* (options: typeof AuthOptions.Type) {
  const database = yield* Database;
  const { siteOrigin, serves } = yield* Environment;
  const email = yield* Email;
  const failures = openEmailFailures(database);
  return openSignIn({
    ...options,
    db: database.db.$client,
    origin: siteOrigin,
    serves: (origin) => Effect.runPromise(serves(origin)),
    secret: yield* (yield* Secrets).key("sign-in"),
    send: (message) =>
      Effect.runPromise(
        Effect.match(email.deliver(message), {
          onSuccess: () => null,
          onFailure: (error) => error.message,
        }),
      ),
    countFailure: (reason) => Effect.runPromise(failures.record(reason)),
  });
});

export default defineModule({
  name: "auth",
  options: AuthOptions,
  needs: [Email],
  provides: [Users],
  migrations,
  privateMigrations,
  permissions: {
    read: {
      label: {
        en: "See why sign-in emails failed",
        fr: "Voir pourquoi des e-mails de connexion ont échoué",
      },
      help: {
        en: "Shows each reason, but not who the email was for.",
        fr: "Affiche chaque raison, mais pas le destinataire de l'e-mail.",
      },
    },
    manage: {
      label: {
        en: "Turn off two-step sign-in for visitors",
        fr: "Désactiver la connexion en deux étapes des visiteurs",
      },
      help: {
        en: "For visitors who lost their authenticator and backup codes. Check who they are first.",
        fr: "Pour les visiteurs qui ont perdu leur application et leurs codes de secours. Vérifiez d'abord leur identité.",
      },
      needs: "visitors",
    },
    delete: {
      label: { en: "Delete visitors' accounts", fr: "Supprimer les comptes des visiteurs" },
      help: {
        en: "The account can't be brought back. Check who is asking first.",
        fr: "Le compte ne peut pas être récupéré. Vérifiez d'abord qui en fait la demande.",
      },
      needs: "visitors",
    },
    visitors: {
      label: {
        en: "See visitors' accounts",
        fr: "Voir les comptes des visiteurs",
      },
      help: {
        en: "Every account with its email address, and who deleted one or turned off two-step sign-in.",
        fr: "Tous les comptes avec leur adresse e-mail, et qui en a supprimé un ou désactivé la connexion en deux étapes.",
      },
    },
  },
  layer: (options) =>
    Layer.effect(
      Users,
      Effect.gen(function* () {
        const signIn = yield* signInFor(options);
        const database = yield* Database;
        return {
          current: (cookie) => Effect.promise(() => signIn.currentUser(cookie)),
          exists: accountExists(database),
          ...openDirectory(database),
        };
      }),
    ),
  make: Effect.fnUntraced(function* (options) {
    const signIn = yield* signInFor(options);
    const database = yield* Database;
    const failures = openEmailFailures(database);
    const accounts = yield* openAccounts();
    /** Better Auth's routes, under `/__pakshi/auth/`. */
    const http: RequestHandler = Effect.fnUntraced(function* (request) {
      const context = yield* Effect.context<InvocationServices>();
      const { after } = yield* Invocation;
      return yield* Effect.promise(() =>
        signIn.handle(request, {
          after: (work) => after(Effect.promise(work)),
          // If staff were first, the account is gone, which is what the visitor asked for.
          remove: (visitor: Visitor) =>
            Effect.runPromise(
              Effect.asVoid(Effect.provideContext(accounts.remove(visitor), context)),
            ),
        }),
      );
    });

    return {
      site: {
        currentUser: operation(Schema.Null, Schema.NullOr(SiteUser), () =>
          Effect.flatMap(Caller, ({ user }) => user),
        ),
      },
      http,
      studio: [visitorPages(database, accounts), failures.studio],
      schedules: [
        {
          name: "clean-up",
          cron: "0 3 * * *",
          timeZone: "UTC",
          run: accounts.cleanUp,
        },
      ],
      staff: {
        turnOffTwoStep: staffOperation({
          permission: "manage",
          input: TwoStepChoice,
          output: Schema.Struct({ visitors: Schema.Int }),
          run: accounts.turnOffTwoStep,
        }),
        deleteVisitor: staffOperation({
          permission: "delete",
          input: VisitorChoice,
          output: Schema.Struct({ deleted: Schema.Boolean }),
          run: accounts.removeChosen,
        }),
      },
    };
  }),
});
