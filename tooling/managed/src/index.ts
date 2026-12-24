import { savePrivateFile } from "@repo/cli-session";
import { createAccounts } from "@repo/cloud-client";
import { readInstallation } from "@repo/cloud-infra";
import * as Redacted from "effect/Redacted";

const usage = `Usage: operator [--stage <name>] <command>
  invite <email>
  reset-password <email>`;

/** What only the operator of a Pakshi Cloud can do. Everybody else uses the pakshi CLI. */
export async function runOperator(argv: string[], open = readInstallation) {
  const [stage = "", command, email, ...rest] =
    argv[0] === "--stage" ? argv.slice(1) : ["prod", ...argv];
  if (!email || rest.length || (command !== "invite" && command !== "reset-password"))
    throw new Error(usage);
  const { url, operatorToken } = await open(stage);
  const accounts = createAccounts(url, Redacted.value(operatorToken));
  if (command === "reset-password") {
    const resetFile = await savePrivateFile(await accounts.resetPassword(email));
    return console.log(JSON.stringify({ resetFile }));
  }
  const { link, expiresAt } = await accounts.inviteAccount(email);
  console.log(JSON.stringify({ inviteFile: await savePrivateFile(link), expiresAt }));
}

if (import.meta.main) await runOperator(process.argv.slice(2));
