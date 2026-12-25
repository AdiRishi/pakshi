import { makeOrganization } from "../people";
import { site } from "../site";

site.on("account.created", ({ account }) => makeOrganization(account));
