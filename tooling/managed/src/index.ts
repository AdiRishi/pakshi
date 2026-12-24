import { savePrivateFile } from "@repo/cli-session";
import { createAccounts } from "@repo/cloud-client";
import { readInstallation } from "@repo/cloud-infra";
import * as Redacted from "effect/Redacted";

const usage = `Usage: operator [--stage <name>] <command>
  invite <email>
  reset-password <email>
  domain <project> <main|detach> <hostname>
  delete-project <project> --confirm <project>`;

/**
 * What only the operator of a Pakshi Cloud can do. Everybody else uses the pakshi CLI. Returns a line
 * of JSON for them.
 */
export async function runOperator(argv: string[], open = readInstallation) {
  const [stage = "", command, ...args] = argv[0] === "--stage" ? argv.slice(1) : ["prod", ...argv];
  const [subject = "", action, last = ""] = args;
  const connect = async () => {
    const { url, operatorToken } = await open(stage);
    return createAccounts(url, Redacted.value(operatorToken));
  };
  if (command === "domain" && args.length === 3 && (action === "main" || action === "detach"))
    return JSON.stringify(
      await (await connect()).changeDomain(subject, { action, hostname: last }),
    );
  if (command === "delete-project" && action === "--confirm" && last === subject && subject) {
    await (await connect()).destroy(subject, console.error);
    return JSON.stringify({ project: subject, status: "destroyed" });
  }
  if (command === "reset-password" && args.length === 1) {
    const link = await (await connect()).resetPassword(subject);
    return JSON.stringify({ resetFile: await savePrivateFile(link) });
  }
  if (command === "invite" && args.length === 1) {
    const { link, expiresAt } = await (await connect()).inviteAccount(subject);
    return JSON.stringify({ inviteFile: await savePrivateFile(link), expiresAt });
  }
  throw new Error(usage);
}

if (import.meta.main) console.log(await runOperator(process.argv.slice(2)));
