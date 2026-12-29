import { LinkList, Loaded, Mark, Page } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { useBackToSettings } from "../back.tsx";
import { words as settingsWords } from "../words.ts";
import { ownerRole, peopleWith, rolesQuery, teamQuery, type Role } from "./data.ts";
import { words } from "./words.ts";

/** What each role is for, and who has it. */
export function RolesPage() {
  const text = useWords(words);
  const { howMany } = useWords(settingsWords);
  const back = useBackToSettings();
  const query = useQuery(rolesQuery);
  const { data: team } = useQuery(teamQuery);

  /** An owner made it, so nothing says what it is for, except for what it can do. */
  const about = (
    { id, help, can }: Role,
    permissions: readonly { name: string; label: string }[],
  ) =>
    id === ownerRole
      ? text.everything
      : (help ??
        permissions
          .filter(({ name }) => can.some((one) => one === name))
          .slice(0, 3)
          .map(({ label }) => label)
          .join(". "));

  return (
    <Page
      title={text.roles}
      back={back}
      mainAction={{
        label: text.newRole,
        icon: <Plus aria-hidden />,
        link: <Link to="/settings/roles/new" />,
      }}
    >
      <div className="max-w-3xl">
        <Loaded from={query}>
          {({ roles, permissions }) => (
            <LinkList
              label={text.roles}
              rows={roles.map((role) => ({
                id: role.id,
                label: role.label,
                detail: about(role, permissions),
                end: role.lost.length ? (
                  <Mark tone="waiting">{text.lostShort}</Mark>
                ) : (
                  <span className="text-muted-foreground">
                    {role.people
                      ? (peopleWith(team, role)?.join(", ") ?? howMany(role.people, 0))
                      : text.nobody}
                  </span>
                ),
                link: <Link to="/settings/roles/$id" params={{ id: role.id }} />,
              }))}
            />
          )}
        </Loaded>
      </div>
    </Page>
  );
}
