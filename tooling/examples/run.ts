import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { copyExample } from "./copy.ts";

const examples = ["food-bank", "newspaper", "singing-school", "starter", "wedding"];

async function run(name: string) {
  let child: ChildProcess | undefined;
  let stopped = false;
  function stop() {
    stopped = true;
    child?.kill();
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  console.log(`Preparing ${name} locally...`);
  const build = spawn(
    "turbo",
    ["run", "compile", `--filter=@example/${name}...`, "--cache=local:rw", "--no-update-notifier"],
    {
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  child = build;
  const [output] = await Promise.all([text(build.stdout), once(build, "close")]);
  if (stopped) return;
  if (build.exitCode !== 0) {
    console.error(output);
    process.exitCode = 1;
    return;
  }

  await using copy = await mkdtempDisposable(join(tmpdir(), `pakshi-${name}-`));
  await copyExample(join(process.cwd(), "examples", name), copy.path);
  if (stopped) return;
  const { PATH, TERM, TZ, LANG } = process.env;
  child = spawn(process.execPath, [join(import.meta.dirname, "serve.ts"), name], {
    cwd: copy.path,
    stdio: "inherit",
    env: {
      PATH,
      TERM,
      TZ,
      LANG,
      HOME: copy.path,
      CLOUDFLARE_CF_FETCH_ENABLED: "false",
      WRANGLER_SEND_METRICS: "false",
    },
  });
  await once(child, "exit");
  if (!stopped) process.exitCode = child.exitCode ?? 1;
}

const [name, ...extra] = process.argv.slice(2);
if (name && examples.includes(name) && !extra.length) {
  await run(name);
} else {
  if (extra.length || (name && !["-h", "--help"].includes(name))) {
    console.error("Choose one example by its folder name.");
    process.exitCode = 1;
  }
  console.log("Run a fresh local example\n");
  for (const folder of examples) console.log(`  pnpm example ${folder}`);
}
