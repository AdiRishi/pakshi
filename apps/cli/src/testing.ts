import { fileURLToPath } from "node:url";

import {
  createStaffClient,
  StaffError,
  type SiteDefinition,
  type StaffClient,
} from "@pakshi/staff";
import type { EmailMessage } from "@repo/email-contract/site";
import type { ModuleOperations } from "@repo/email-contract/staff";
import { start } from "@repo/local-dev/start";

export interface TestSite<Site extends SiteDefinition = SiteDefinition> {
  /** The site's address, such as "http://localhost:5173/". */
  readonly site: string;
  /** Calls the staff API with every permission. */
  readonly staff: StaffClient<Site>;
  /** Every email the site has sent, oldest first. They never leave this computer. */
  emails(): Promise<readonly EmailMessage[]>;
  /** Stops the site and deletes what it stored. */
  stop(): Promise<void>;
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
    staff: base,
    authorization,
    stop,
  } = await start(process.execPath, [cli, "dev", "--fresh"]);
  const staff = createStaffClient<Site>(new URL(base), { Authorization: authorization });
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
