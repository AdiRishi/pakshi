import { Empty, Failed, Loaded, Loading, Mark, Page, Section } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";

import { useTitleOf } from "../../../fields/describe.ts";
import { useWords } from "../../../i18n/words.ts";
import { SecondStep } from "../../../money/second-step.tsx";
import { useMe } from "../../../shell/me.ts";
import { NotFound } from "../../../shell/not-found.tsx";
import {
  accessQuery,
  ownerRole,
  rolesQuery,
  teamQuery,
  type Access,
  type Roles,
  type Team,
} from "../data.ts";
import { RoleDialog } from "../dialogs.tsx";
import { words as teamWords } from "../words.ts";
import { AssignmentsPanel } from "./panel.tsx";
import { Rights, roleNameIn, useCollectionName } from "./rights.tsx";
import { words } from "./words.ts";

type Member = Team["members"][number];
type Directory = Access["directories"][number];

export function PersonPage() {
  const { id } = getRouteApi("/studio/settings/team/$id").useParams();
  const { isLooking } = useMe();
  const team = useQuery(teamQuery);
  if (isLooking) return <OwnOnly />;
  return (
    <Loaded from={team}>
      {({ members }) => {
        const member = members.find((one) => one.id === id);
        return member ? <Person key={id} member={member} /> : <NotFound />;
      }}
    </Loaded>
  );
}

function useBackToTeam() {
  const { team } = useWords(teamWords);
  return { label: team, link: <Link to="/settings/team" /> };
}

function OwnOnly() {
  const text = useWords(words);
  return (
    <Page title={text.assignments} back={useBackToTeam()}>
      <Empty title={text.ownOnly}>{text.ownOnlyWhy}</Empty>
    </Page>
  );
}

/** What somebody can do on the site, and apart from that, which records they work with. */
function Person({ member }: { member: Member }) {
  const text = useWords(words);
  const { you } = useWords(teamWords);
  const back = useBackToTeam();
  const nameOf = useCollectionName();
  const isOwn = useMe().id === member.id;
  const access = useQuery(accessQuery(member.id));
  const roles = useQuery(rolesQuery);
  const [open, setOpen] = useState<"role" | Directory>();
  const close = () => setOpen(undefined);
  const controlled = access.data?.directories.flatMap(({ collections }) => collections) ?? [];
  const error = access.error ?? roles.error;

  return (
    <Page title={isOwn ? you(member.name) : member.name} back={back} facts={member.email}>
      <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
        <Section
          title={text.siteRole}
          description={
            controlled.length ? text.siteRoleWhy(text.names(controlled.map(nameOf))) : undefined
          }
          // Nobody can lock themselves out.
          action={isOwn ? undefined : { label: text.changeRole, onAction: () => setOpen("role") }}
        >
          <p className="font-semibold">{member.role.label}</p>
        </Section>
        {error ? (
          // The last answer can show access that somebody has just taken away.
          <Failed
            error={error}
            onRetry={async () => {
              await Promise.all([access.refetch(), roles.refetch()]);
            }}
          />
        ) : access.data && roles.data ? (
          access.data.directories.map((one) => (
            <Assigned
              key={one.directory}
              member={member}
              directory={one}
              access={access.data}
              roles={roles.data}
              onChange={() => setOpen(one)}
            />
          ))
        ) : (
          <Loading />
        )}
      </div>
      {open === "role" && <RoleDialog member={member} onClose={close} />}
      {open !== undefined && open !== "role" && access.data && roles.data && (
        <SecondStep onClose={close}>
          <AssignmentsPanel
            member={member}
            directory={open}
            access={access.data}
            roles={roles.data}
            onClose={close}
          />
        </SecondStep>
      )}
    </Page>
  );
}

interface AssignedProps {
  member: Member;
  directory: Directory;
  access: Access;
  roles: Roles;
  onChange: () => void;
}

function Assigned({
  member,
  directory: { directory, collections },
  access,
  roles,
  onChange,
}: AssignedProps) {
  const text = useWords(words);
  const nameOf = useCollectionName();
  const titleOf = useTitleOf();
  const roleName = roleNameIn(roles);
  const mine = access.assignments.filter((one) => one.directory === directory);
  const title = text.in(nameOf(directory));
  const opened = text.names(collections.map(nameOf));
  return (
    <Section
      title={title}
      description={text.decide(opened)}
      action={{ label: text.change, about: title, onAction: onChange }}
    >
      {mine.length === 0 ? (
        <div className="grid gap-1">
          <p className="font-semibold">
            <Mark tone="waiting">{text.none}</Mark>
          </p>
          <p className="max-w-prose">
            {text.noneWhy(member.name, opened)} {member.role.id === ownerRole && text.ownersToo}
          </p>
        </div>
      ) : (
        <>
          <ul aria-label={title} className="border-border divide-border divide-y border-y">
            {mine.map(({ target, role }) => (
              <li key={target} className="flex flex-wrap justify-between gap-x-4 py-2">
                <span className="min-w-0 font-semibold wrap-anywhere">
                  {target === null
                    ? text.all(nameOf(directory))
                    : titleOf(access.titles, directory, target)}
                </span>
                <span>{roleName(role)}</span>
              </li>
            ))}
          </ul>
          <Rights all={roles} roles={mine.map(({ role }) => role)} collections={collections} />
        </>
      )}
    </Section>
  );
}
