import { Notice, Section } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { UserRound } from "lucide-react";

import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { Row, Rows } from "../frame/rows";
import { words as firstOwnerWords } from "./first-owner-words";
import { words as permissionWords } from "./permission-words";
import { words } from "./words";

const route = getRouteApi("/_app/organizations/$id_/permissions/$name");

/** Everybody in the organization of a site, with how much they may do in its hosting. */
export function SiteAccess() {
  const { organizationId: id, members, grants } = route.useLoaderData();
  const { name } = route.useParams();
  const { id: me, organizations } = useMe();
  const people = useWords(words);
  const text = useWords(permissionWords);
  const { firstOwner } = useWords(firstOwnerWords);
  return (
    <Page
      title={text.title(name)}
      back={{
        label: organizations.find((one) => one.id === id)?.name ?? people.organization,
        link: <Link to="/organizations/$id" params={{ id }} />,
      }}
    >
      <div className="grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-4">
        <Notice
          title={text.studio}
          actions={[
            {
              label: firstOwner,
              link: <Link to="/organizations/$id/studio/$name" params={{ id, name }} />,
            },
          ]}
        >
          {text.studioWhy}
        </Notice>
        <Section title={text.people} description={text.peopleWhy}>
          <Rows label={text.people}>
            {members.map(({ id: member, accountId, name: called, email, role, isBlocked }) => {
              const who = called ?? email;
              return (
                <Row
                  key={member}
                  icon={<UserRound />}
                  title={accountId === me ? `${who} (${people.you})` : who}
                  link={
                    <Link
                      to="/organizations/$id/permissions/$name/$member"
                      params={{ id, name, member }}
                    />
                  }
                  detail={[...(called === null ? [] : [email]), people.roles[role]].join(", ")}
                  end={text.count(
                    grants.filter(({ membershipId }) => membershipId === member).length,
                  )}
                  state={isBlocked ? { tone: "bad", label: text.blocked } : undefined}
                />
              );
            })}
          </Rows>
        </Section>
      </div>
    </Page>
  );
}
