import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import {
  createStaffClient,
  StaffError,
  type Json,
  type SiteDefinition,
  type StaffClient,
} from "@pakshi/staff";
import type { EmailMessage } from "@repo/email-contract/site";
import type { ModuleOperations } from "@repo/email-contract/staff";
import { start } from "@repo/local-dev/start";
import * as Schema from "effect/Schema";

export interface TestSite<Site extends SiteDefinition = SiteDefinition> {
  /** The site's address, such as "http://localhost:5173/". */
  readonly site: string;
  /** Calls the staff API as the owner of the site's Studio, owner@example.com. */
  readonly staff: StaffClient<Site>;
  /** Every email the site has sent, oldest first. They never leave this computer. */
  emails(): Promise<readonly EmailMessage[]>;
  /** Stops the site and deletes what it stored. */
  stop(): Promise<void>;
}

const readInvitation = Schema.decodeUnknownSync(Schema.Struct({ token: Schema.String }));

/** Creates the owner's account, as the first invitation to Studio does, and signs in. */
async function signInOwner(base: URL, authorization: string) {
  async function post(path: string, body: Json, headers: Readonly<Record<string, string>>) {
    const response = await fetch(new URL(path, base), {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new StaffError(response.status, await response.text());
    return response;
  }
  const invited = await post(
    "bootstrap",
    { email: "owner@example.com" },
    { Authorization: authorization },
  );
  const { token } = readInvitation(await invited.json());
  const { origin } = base;
  const owner = { token, name: "Owner", password: randomUUID() };
  const { headers } = await post("invitations/accept", owner, { Origin: origin });
  const cookies = headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
  return { Origin: origin, Cookie: cookies.join("; ") };
}

const cli = fileURLToPath(new URL("./index.js", import.meta.url));

/**
 * Starts the site in the current folder with empty storage, as `pakshi dev --fresh` does. Pass the
 * type of its definition, as in `startSite<typeof config>()`, to get the fields of its records.
 */
export async function startSite<Site extends SiteDefinition = SiteDefinition>(): Promise<
  TestSite<Site>
> {
  const {
    site,
    staff: address,
    authorization,
    stop,
  } = await start(process.execPath, [cli, "dev", "--fresh"]);
  const base = new URL(address);
  const session = await signInOwner(base, authorization).catch(async (error) => {
    await stop();
    throw error;
  });
  const staff = createStaffClient<Site>(base, session);
  const callEmail = staff.module<{ handlers?: { staff: ModuleOperations } }>("email");
  return {
    site,
    staff,
    async emails() {
      try {
        return await callEmail("testInbox", null);
      } catch (error) {
        if (error instanceof StaffError && error.status === 404)
          throw new Error("This site has no Email module. See pnpm exec pakshi docs email.", {
            cause: error,
          });
        throw error;
      }
    },
    stop,
  };
}
