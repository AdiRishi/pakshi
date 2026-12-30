import { type SitePermission, sitePermissions } from "@repo/cloud-contract/site-permissions";
import { CheckField, Empty, Fields, Form, Mark, Notice, useForm } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { grantSitePermission, type openSiteGrants, revokeSitePermission } from "../../pages/people";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { tasks, words as permissionWords } from "./permission-words";
import { words } from "./words";

const route = getRouteApi("/_app/organizations/$id_/permissions/$name_/$member");
type Member = Awaited<ReturnType<typeof openSiteGrants>>["members"][number];

const groups = ["overview", "previews", "releases", "setup", "data", "ending"] as const;
/** Only where each one stands. Every permission is chosen by itself. */
const groupOf = {
  "site.read": "overview",
  "activity.read": "overview",
  "failures.read": "overview",
  "source.read": "overview",
  "previews.create": "previews",
  "previews.read": "previews",
  "previews.review": "previews",
  "previews.inbox": "previews",
  "previews.end": "previews",
  "releases.read": "releases",
  "releases.deploy": "releases",
  "releases.publish": "releases",
  "releases.rollback": "releases",
  "releases.discard": "releases",
  "domains.read": "setup",
  "domains.manage": "setup",
  "secrets.read": "setup",
  "secrets.set": "setup",
  "secrets.delete": "setup",
  "deployKeys.manage": "setup",
  "site.renewKey": "setup",
  "data.import": "data",
  "data.export": "data",
  "data.restore": "data",
  "data.rewind": "data",
  "accounts.signInLink": "data",
  "site.availability": "ending",
  "site.delete": "ending",
} satisfies Record<SitePermission, (typeof groups)[number]>;

export function MemberAccess() {
  const { organizationId: id, members } = route.useLoaderData();
  const { name, member: chosen } = route.useParams();
  const text = useWords(permissionWords);
  const member = members.find((one) => one.id === chosen);
  // Without the key, an error about one person would stay on the page of the next.
  if (member) return <Editor key={member.id} member={member} />;
  const list = <Link to="/organizations/$id/permissions/$name" params={{ id, name }} />;
  return (
    <Page title={text.title(name)}>
      <Empty title={text.gone} action={{ label: text.people, link: list }}>
        {text.goneWhy}
      </Empty>
    </Page>
  );
}

type Choices = { readonly [Permission in SitePermission]?: boolean };

function Editor({ member }: { readonly member: Member }) {
  const { projectId, ownership, organizationId, grants } = route.useLoaderData();
  const { name } = route.useParams();
  const { id: me } = useMe();
  const people = useWords(words);
  const text = useWords(permissionWords);
  const describe = useWords(tasks);
  const granting = useAction(grantSitePermission);
  const revoking = useAction(revokeSitePermission);
  const { id: membershipId, email, role, isBlocked } = member;
  const held = new Map(
    grants.flatMap((grant) =>
      grant.membershipId === membershipId ? [[grant.permission, grant.id] as const] : [],
    ),
  );
  const form = useForm<Choices>({
    saved: Object.fromEntries(sitePermissions.map((one) => [one, held.has(one)])),
    save: async (_, changes) => {
      // One at a time, so that a refusal leaves only what is still to do.
      for (const permission of sitePermissions) {
        const isAllowed = changes[permission];
        if (isAllowed === undefined) continue;
        const { label } = describe[permission];
        const grantId = held.get(permission);
        if (!isAllowed && grantId === undefined)
          return { problem: text.notSaved(label, text.isOld) };
        const answer =
          isAllowed || grantId === undefined
            ? await granting.run({ projectId, ownership, membershipId, permission })
            : await revoking.run({ projectId, ownership, grantId });
        if (!answer.ok) return { problem: text.notSaved(label, answer.message) };
      }
      return undefined;
    },
  });
  const who = member.name ?? email;
  const added = sitePermissions.filter((one) => form.values[one] && !held.has(one));
  const removed = sitePermissions.filter((one) => !form.values[one] && held.has(one));
  return (
    <Page
      title={member.accountId === me ? `${who} (${people.you})` : who}
      back={{
        label: text.title(name),
        link: (
          <Link to="/organizations/$id/permissions/$name" params={{ id: organizationId, name }} />
        ),
      }}
      state={isBlocked && <Mark tone="bad">{text.blocked}</Mark>}
      facts={[...(member.name === null ? [] : [email]), people.roles[role]].join(", ")}
      saving={{
        submit: text.save,
        done: text.saved,
        needsPerson: {
          kind: "allow",
          consequence:
            form.isSaving || !(added.length + removed.length)
              ? text.saving(who, name)
              : text.change(added.length, removed.length, who, name),
        },
      }}
    >
      <div className="grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-4">
        {isBlocked && (
          <Notice tone="waiting" title={text.isBlocked}>
            {text.isBlockedWhy}
          </Notice>
        )}
        {/* The save bar goes when a colleague has already made the refused change. */}
        {form.problem !== undefined && !form.hasChanges && (
          <Notice tone="bad">{form.problem}</Notice>
        )}
        <p className="text-muted-foreground max-w-prose text-pretty">{text.hostingOnly}</p>
        <Form form={form}>
          {groups.map((group) => (
            <Fields key={group} title={text.groups[group]}>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-4 md:grid-cols-2">
                {sitePermissions
                  .filter((one) => groupOf[one] === group)
                  .map((one) => (
                    <CheckField
                      key={one}
                      {...describe[one]}
                      {...form.field(one)}
                      value={form.values[one] === true}
                      isDisabled={isBlocked && !held.has(one)}
                    />
                  ))}
              </div>
            </Fields>
          ))}
        </Form>
      </div>
    </Page>
  );
}
