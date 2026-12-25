import { addOrganization } from "../people";
import { site } from "../site";

site.on("account.created", ({ account }) => addOrganization(account));
