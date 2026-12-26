import { createFileRoute } from "@tanstack/react-router";

import { openAccount } from "../../blocks/account-actions";
import { openComputers } from "../../pages/frame";
import { Account } from "../../screens/account/account";

export const Route = createFileRoute("/_app/account")({
  loader: async () => {
    const [account, connected] = await Promise.all([openAccount(), openComputers()]);
    return { account, ...connected };
  },
  component: Account,
});
