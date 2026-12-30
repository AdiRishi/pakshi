import type { OrganizationRole } from "@repo/cloud-contract";
import type { Action } from "@repo/ui";
import { useAction } from "pakshi/react";

import { setRole, takeOut } from "../../pages/people";
import { useWords } from "../../words";
import { orSay } from "../use-do";
import { words } from "./words";

interface Membership {
  readonly id: string;
  /** Who it is, as the page names them. */
  readonly who: string;
  readonly role: OrganizationRole;
  readonly organization: { readonly id: string; readonly name: string };
  readonly isMe: boolean;
}

/** What somebody can do with a role in an organization, on the page of the organization and on that of the person. */
export function useRoleActions() {
  const text = useWords(words);
  const changing = useAction(setRole);
  const leaving = useAction(takeOut);
  return ({ id, who, role, organization, isMe }: Membership) => {
    const next = role === "lead" ? "developer" : "lead";
    const label = text.makeRole[next];
    const change: Action = {
      label,
      about: `${who}, ${organization.name}`,
      onAction: async () => {
        await orSay(changing.run)({ organization: organization.id, id, role: next });
      },
      asks: {
        kind: "allow",
        question: text.makeRoleAsk[next](who, organization.name),
        consequence: text.makeRoleWhy[next],
        confirm: label,
      },
    };
    const leave: Action = {
      label: isMe ? text.leave : text.takeOut,
      onAction: async () => {
        await orSay(leaving.run)({ organization: organization.id, id });
      },
      asks: {
        kind: "delete",
        question: isMe ? text.leaveAsk(organization.name) : text.takeOutAsk(who, organization.name),
        consequence: isMe ? text.leaveWhy : text.takeOutWhy,
        confirm: isMe ? text.leave : text.takeOut,
      },
    };
    return { change, leave };
  };
}
