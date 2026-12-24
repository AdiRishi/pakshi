import { passwordRecovery } from "@repo/sign-in";
import { clearAttempts } from "@repo/staff-directory";

import { accountDirectory, CloudError, type CloudBindings } from "./access.ts";

async function recovery(env: CloudBindings, email: string) {
  const account = await env.STAFF_DB.prepare("SELECT id, email FROM staff_user WHERE email = ?")
    .bind(email)
    .first<{ id: string; email: string }>();
  return account && passwordRecovery(accountDirectory(env), account);
}

export async function issuePasswordReset(env: CloudBindings, email: string) {
  const link = await (await recovery(env, email))?.issue();
  if (!link) throw new CloudError(404, `Nobody has an account with the address ${email}.`);
  return link;
}

export async function resetPassword(
  env: CloudBindings,
  { email, token, password }: { email: string; token: string; password: string },
) {
  if (!(await (await recovery(env, email))?.reset(token, password)))
    throw new CloudError(410, "This link has expired, or it's for another email address.");
  await clearAttempts(env.STAFF_DB, env.STAFF_SECRET, email);
}
