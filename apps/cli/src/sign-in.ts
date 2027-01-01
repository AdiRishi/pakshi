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
const cf = fileURLToPath(new URL("bin/cf", import.meta.resolve("cf/package.json")));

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

const { PATH, SystemRoot } = process.env;

export const openInBrowser = (address: string) => {
  const options = { stdin: "ignore", stdout: "ignore", stderr: "ignore" } as const;
  const open =
    process.platform === "win32"
      ? ChildProcess.make("rundll32.exe", ["url.dll,FileProtocolHandler", address], options)
      : ChildProcess.make(process.platform === "darwin" ? "open" : "xdg-open", [address], options);
  return open.pipe(
    Effect.flatMap((child) => child.unref),
    Effect.ignore,
  );
};

// A browser launched by cf would inherit its disposable profile on Linux.
const openVerification = Effect.fnUntraced(function* ([
  title,
  address,
  prompt,
  code,
]: readonly string[]) {
  if (
    title !== "To authorize cf, please visit:" ||
    prompt !== "and enter the code:" ||
    !address ||
    !/^https:\/\/dash\.cloudflare\.com\/[A-Za-z0-9_/-]*$/u.test(address) ||
    !code ||
    !/^[A-Za-z0-9-]{4,16}$/u.test(code)
  )
    return;
  yield* Console.error(`Enter ${code} in your browser. If it doesn't open, visit ${address}.`);
  yield* openInBrowser(address);
});

/** cf stores a refresh token on login. Discard the whole temporary profile before installation. */
export const browserLogin = Effect.fnUntraced(function* (scopes: readonly string[]) {
  const fs = yield* FileSystem.FileSystem;
  const folder = yield* fs.makeTempDirectoryScoped();
  const login = yield* ChildProcess.make(
    process.execPath,
    [cf, "auth", "login", "--no-browser", "--scopes", ...scopes],
    {
      cwd: folder,
      stdout: "ignore",
      env: {
        PATH,
        SystemRoot,
        HOME: folder,
        USERPROFILE: folder,
        XDG_CONFIG_HOME: folder,
        XDG_CACHE_HOME: folder,
        // The CLI flag persists the preference and can remove existing encrypted profiles.
        CLOUDFLARE_AUTH_USE_KEYRING: "false",
      },
    },
  );
  yield* login.stderr.pipe(
    Stream.decodeText,
    Stream.splitLines,
    Stream.map((line) => line.trim()),
    Stream.filter((line) => line !== ""),
    Stream.sliding(4),
    Stream.runForEach(openVerification),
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
  const file = /^OAuth token from (.+\.json)$/u.exec(authSource)?.[1];
  if (!file)
    return yield* new SignInNeeded({
      reason: authSource.endsWith(".enc")
        ? "Pakshi can't use the encrypted profile saved by `cf`."
        : "Pakshi can't use this Cloudflare login.",
    });
  return { token: yield* loginFrom(file), until: expiresAt.getTime() };
}).pipe(
  Effect.mapError((error) =>
    error instanceof SignInNeeded
      ? error
      : new SignInNeeded({ reason: "Pakshi couldn't read a Cloudflare login." }),
  ),
);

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
