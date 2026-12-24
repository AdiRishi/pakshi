import { setTimeout } from "node:timers/promises";

import { ControlError, createAccounts } from "@repo/cloud-client";
import { readOnlyScopes } from "@repo/cloud-contract";

import { cloudSession, forgetSession, linkProject, saveSession } from "./store.ts";

interface LoginOptions {
  origin?: string | undefined;
  project?: string | undefined;
  readOnly: boolean;
  cwd?: string;
}

function localLogin() {
  if (process.env.PAKSHI_CLOUD_TOKEN !== undefined) {
    throw new Error("Unset PAKSHI_CLOUD_TOKEN to manage a local login.");
  }
}

export async function startLogin(options: LoginOptions) {
  localLogin();
  const { origin, project: linked, token } = await cloudSession(options.origin, options.cwd);
  if (linked && options.project && linked !== options.project)
    throw new Error(`This directory is linked to ${linked}. Use pakshi projects link to switch.`);
  const project = linked ?? options.project;
  const challenge = await createAccounts(origin).startLogin({
    project,
    readOnly: options.readOnly,
  });
  const client = createAccounts(origin, challenge.token);
  return {
    code: challenge.code,
    url: origin + "/cloud/login",
    async wait(signal?: AbortSignal) {
      try {
        while (Date.now() < challenge.expiresAt) {
          await setTimeout(1000, undefined, { signal });
          const approved = await client.scopes().catch((error: Error) => {
            if (error instanceof ControlError && error.status === 401)
              throw new Error("The login expired or was denied. Run pakshi login again.");
            throw error;
          });
          signal?.throwIfAborted();
          if (!approved) continue;
          if (
            (project && approved.project !== project) ||
            (options.readOnly && approved.scopes.some((scope) => !readOnlyScopes.includes(scope)))
          ) {
            throw new Error("The approved session does not match the requested login.");
          }
          const current = await cloudSession(origin, options.cwd);
          if (current.project !== linked || current.token !== token) {
            throw new Error("The login or project changed while you were signing in. Try again.");
          }
          if (token) await createAccounts(origin, token).logout();
          if (!linked && approved.project) await linkProject(origin, approved.project, options.cwd);
          await saveSession(origin, challenge.token);
          return approved;
        }
        throw new Error("The login expired. Run pakshi login again.");
      } catch (error) {
        await client.logout();
        throw error;
      }
    },
  };
}

export async function logout(origin?: string) {
  localLogin();
  const session = await cloudSession(origin);
  if (!session.token) return;
  await createAccounts(session.origin, session.token).logout();
  await forgetSession(session.origin);
}
