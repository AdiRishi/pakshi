import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { Credentials, SignInNeeded } from "@repo/deploy";
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

/** Cloudflare's own command, which comes with this package. A project may not have it in its PATH. */
export const cf = fileURLToPath(new URL("bin/cf", import.meta.resolve("cf/package.json")));

/** What `cf auth whoami` says. It never prints the token, only the file that has it. */
const WhoAmI = Schema.fromJsonString(
  Schema.Struct({ authSource: Schema.String, expiresAt: Schema.DateFromString }),
);
const LoginFile = Schema.fromJsonString(
  Schema.Struct({ oauth_token: Schema.RedactedFromValue(Schema.NonEmptyString) }),
);
const loginFrom = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const { oauth_token } = yield* fs
    .readFileString(file)
    .pipe(Effect.flatMap(Schema.decodeEffect(LoginFile)));
  return oauth_token;
});

const browserEnvironment = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  DISPLAY: process.env.DISPLAY,
  WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY,
  XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
  DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
  SystemRoot: process.env.SystemRoot,
};

/** cf stores a refresh token on login. Discard the whole temporary profile before installation. */
export const browserLogin = Effect.fnUntraced(function* (scopes: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const login = yield* ChildProcess.make(
    process.execPath,
    [cf, "auth", "login", "--no-use-keyring", "--scopes", ...scopes],
    {
      cwd: folder,
      env: {
        ...browserEnvironment,
        XDG_CONFIG_HOME: folder,
        XDG_CACHE_HOME: folder,
      },
    },
  );
  yield* login.all.pipe(
    Stream.decodeText,
    Stream.splitLines,
    Stream.runForEach((line) =>
      line.startsWith("Opening a link in your default browser: https://dash.cloudflare.com/")
        ? Console.error(line)
        : Effect.void,
    ),
  );
  if ((yield* login.exitCode) !== 0)
    return yield* new SignInNeeded({
      reason: "Cloudflare sign-in was declined or did not finish.",
    });
  return yield* loginFrom(join(folder, "cloudflare", "config", "default.json"));
}, Effect.scoped);

/**
 * The login of the `cf` command for this folder. The command renews a login that has run out, and
 * knows which of its profiles belongs here.
 */
const readLogin = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner;
  const whoAmI = yield* spawner.string(ChildProcess.make(process.execPath, [cf, "auth", "whoami"]));
  const { authSource, expiresAt } = yield* Schema.decodeEffect(WhoAmI)(whoAmI);
  const file = /from (.+\.json)$/u.exec(authSource)?.[1] ?? "";
  return { token: yield* loginFrom(file), until: expiresAt.getTime() };
}).pipe(Effect.mapError(() => new SignInNeeded({ reason: "There is no sign-in for Cloudflare." })));

/** CLOUDFLARE_API_TOKEN, or else the login of `cf`, which is read again when it runs out. */
export const SignInLayer = Layer.effect(
  Credentials,
  Effect.gen(function* () {
    const given = yield* Config.option(Config.Redacted("CLOUDFLARE_API_TOKEN"));
    if (Option.isSome(given)) return Credentials.of({ token: Effect.succeed(given.value) });

    const services = yield* Effect.context<ChildProcessSpawner | FileSystem.FileSystem>();
    const known = yield* Ref.make({ token: Redacted.make(""), until: 0 });
    const token = Effect.gen(function* () {
      const { token, until } = yield* Ref.get(known);
      if (until > (yield* Clock.currentTimeMillis)) return token;
      const login = yield* readLogin;
      yield* Ref.set(known, login);
      return login.token;
    }).pipe(Effect.provideContext(services));
    // Several requests start at once, and one of them has to ask first.
    const oneAtATime = yield* Semaphore.make(1);
    return Credentials.of({ token: oneAtATime.withPermits(1)(token) });
  }),
);
