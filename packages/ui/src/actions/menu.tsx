import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu";
import { Ellipsis } from "lucide-react";
import { Fragment, type ReactNode } from "react";

import { useUi } from "../app/context.ts";
import { isDestructive, type Action } from "./action.ts";
import { runAction } from "./question.tsx";

interface ActionMenuProps {
  /** Names the menu for people who can't see what it belongs to, such as "Actions for order 1042". */
  label: string;
  /** Lines stand between the groups. */
  groups: readonly (readonly Action[])[];
  /** What the button shows. Three dots if nothing is here. */
  children?: ReactNode;
  variant?: "outline" | "quiet";
}

export function ActionMenu({ label, groups, children, variant = "outline" }: ActionMenuProps) {
  const { texts, explain } = useUi();
  const filled = groups.filter((group) => group.length > 0);
  if (!filled.length) return null;
  return (
    <Menu
      presentation="auto"
      pendingAnnouncement={texts.working}
      onAction={(name) => {
        const [group, index] = name.split(".").map(Number);
        const action = filled[group ?? -1]?.[index ?? -1];
        return action && "onAction" in action ? runAction(action, explain) : undefined;
      }}
    >
      <MenuTrigger data-variant={variant} aria-label={label}>
        {children ?? <Ellipsis aria-hidden />}
      </MenuTrigger>
      <MenuContent align="end">
        {filled.map((group, at) => (
          <Fragment key={group[0]?.label}>
            {at > 0 && <MenuSeparator />}
            {group.map((action, index) => (
              <MenuItem
                key={action.label}
                value={`${at}.${index}`}
                disabled={action.isDisabled}
                {...("link" in action
                  ? { render: action.link }
                  : { "data-destructive": isDestructive(action.asks?.kind) || undefined })}
              >
                {action.icon}
                {action.label}
              </MenuItem>
            ))}
          </Fragment>
        ))}
      </MenuContent>
    </Menu>
  );
}
