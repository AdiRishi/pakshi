import { organizationRoles, type OrganizationRole } from "@repo/cloud-contract/organization-roles";
import {
  type Action,
  FormDialog,
  LinkList,
  RadioField,
  Section,
  TextField,
  TextLink,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { ArrowRightLeft, Globe, Pencil, Trash2, UserPlus, UserRound } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import {
  addMember,
  endOrganization,
  type openOrganization,
  rename,
  reviseInvitation,
} from "../../pages/people";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { Row, Rows } from "../frame/rows";
import { State } from "../sites/state";
import { words as siteWords } from "../sites/words";
import { orRefuseForm, orSay } from "../use-do";
import { words as firstOwnerWords } from "./first-owner-words";
import { useRoleActions } from "./roles";
import { words } from "./words";

const route = getRouteApi("/_app/organizations/$id");
type Member = Awaited<ReturnType<typeof openOrganization>>["members"][number];
/** Stands for an address that somebody types. */
const other = "other";

export function Organization() {
  const {
    id,
    name,
    canManage,
    isAdministrator,
    members,
    offers,
    invitations,
    allSites,
    managedSites,
  } = route.useLoaderData();
  const text = useWords(words);
  const site = useWords(siteWords);
  const { firstOwner, recovery } = useWords(firstOwnerWords);
  const { hasOrganizations } = useMe();
  const deleting = useAction(endOrganization);
  const revise = useAction(reviseInvitation);
  const { momentInside } = useFormat();
  const [isAdding, setIsAdding] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const naming = useAction(rename);
  const nameForm = useForm({
    saved: { name },
    required: ["name"],
    save: async (next) => orRefuseForm(naming.run)({ id, name: next.name.trim() }),
  });
  const more: readonly (readonly Action[])[] = isAdministrator
    ? [
        [
          {
            label: `${text.rename}…`,
            icon: <Pencil aria-hidden />,
            onAction: () => setIsRenaming(true),
          },
          {
            label: text.activity,
            link: <Link to="/activity" search={{ filters: { organization: id } }} />,
          },
        ],
        [
          {
            label: text.deleteOrganization,
            icon: <Trash2 aria-hidden />,
            onAction: async () => {
              await orSay(deleting.run)({ id });
            },
            asks: {
              kind: "delete",
              question: text.deleteOrganizationAsk(name),
              consequence: text.deleteOrganizationWhy,
              confirm: text.deleteOrganization,
            },
          },
        ],
      ]
    : [];
  return (
    <Page
      title={name}
      facts={`${text.members(members.length)}, ${text.sites(managedSites.length || allSites)}`}
      {...((isAdministrator || hasOrganizations) && {
        back: { label: text.organizations, link: <Link to="/organizations" /> },
      })}
      more={more}
      {...(canManage && {
        mainAction: {
          label: text.invite,
          icon: <UserPlus aria-hidden />,
          onAction: () => setIsAdding(true),
        },
      })}
      aside={<OrganizationSites />}
    >
      {offers.length > 0 && (
        <Section title={text.offers}>
          <Rows label={text.offers}>
            {offers.map((offer) => (
              <Row
                key={offer.name}
                icon={<ArrowRightLeft />}
                title={offer.name}
                detail={text.offeredBy(offer.by, offer.from)}
                state={{ tone: "waiting", label: text.waits }}
                actions={[
                  {
                    label: site.look,
                    about: offer.name,
                    link: <Link to="/sites/$name/take" params={{ name: offer.name }} />,
                  },
                ]}
              />
            ))}
          </Rows>
        </Section>
      )}
      {invitations.length > 0 && (
        <Section title={text.invitations}>
          <Rows label={text.invitations}>
            {invitations.map(({ id: invitation, email, role, expiresAt, state }) => (
              <Row
                key={invitation}
                icon={<UserPlus />}
                title={email}
                detail={
                  state === "open"
                    ? text.expires(momentInside(expiresAt.getTime()))
                    : text.invitationStates[state]
                }
                end={text.roles[role]}
                actions={[
                  ...(state === "moved"
                    ? []
                    : [
                        {
                          label: text.resend,
                          about: email,
                          onAction: async () => {
                            await orSay(revise.run)({
                              organization: id,
                              id: invitation,
                              choice: "resend",
                            });
                          },
                        },
                      ]),
                  {
                    label: text.revoke,
                    about: email,
                    onAction: async () => {
                      await orSay(revise.run)({
                        organization: id,
                        id: invitation,
                        choice: "revoke",
                      });
                    },
                  },
                ]}
              />
            ))}
          </Rows>
        </Section>
      )}
      <Section title={text.people} description={text.permissionsApart}>
        <Rows label={text.people}>
          {members.map((member) => (
            <MemberRow key={member.id} member={member} />
          ))}
        </Rows>
      </Section>
      {managedSites.length > 0 && (
        <Section title={text.sitePermissions} description={text.sitePermissionsWhy}>
          <Rows label={text.sitePermissions}>
            {managedSites.map(({ name: managed }) => (
              <Row
                key={managed}
                icon={<Globe />}
                title={managed}
                link={
                  <Link to="/organizations/$id/permissions/$name" params={{ id, name: managed }} />
                }
                actions={[
                  {
                    label: recovery,
                    about: managed,
                    link: (
                      <Link to="/organizations/$id/recovery/$name" params={{ id, name: managed }} />
                    ),
                  },
                  {
                    label: firstOwner,
                    about: managed,
                    link: (
                      <Link to="/organizations/$id/studio/$name" params={{ id, name: managed }} />
                    ),
                  },
                ]}
              />
            ))}
          </Rows>
        </Section>
      )}
      {isAdding && <Add onClose={() => setIsAdding(false)} />}
      <FormDialog
        form={nameForm}
        title={text.rename}
        submit={text.rename}
        done={text.renamed}
        isOpen={isRenaming}
        onOpenChange={setIsRenaming}
      >
        <TextField label={text.organizationName} maxLength={60} {...nameForm.field("name")} />
      </FormDialog>
    </Page>
  );
}

function MemberRow({ member }: { readonly member: Member }) {
  const { id, name, canManage, isAdministrator } = route.useLoaderData();
  const text = useWords(words);
  const { id: me } = useMe();
  const actionsFor = useRoleActions();
  const { accountId, email, role } = member;
  const isMe = accountId === me;
  const who = member.name ?? email;
  const { change, leave } = actionsFor({
    id: member.id,
    who,
    role,
    organization: { id, name },
    isMe,
  });
  return (
    <Row
      icon={<UserRound />}
      title={isMe ? `${who} (${text.you})` : who}
      link={isAdministrator ? <Link to="/people/$id" params={{ id: accountId }} /> : undefined}
      detail={member.name === null ? undefined : email}
      end={text.roles[role]}
      {...((canManage || isMe) && {
        more: {
          label: text.actionsFor(who),
          groups: [canManage ? [change] : [], [leave]],
        },
      })}
    />
  );
}

/** What the organization works on, whichever changed last is first. */
function OrganizationSites() {
  const { id, sites, allSites, managedSites } = route.useLoaderData();
  const { organizations } = useMe();
  const isOwner = organizations.some((org) => org.id === id && org.isOwner);
  const text = useWords(words);
  const { title } = useWords(siteWords);
  return (
    <Section title={title}>
      {sites.length ? (
        <LinkList
          label={title}
          rows={sites.map(({ name, state }) => ({
            id: name,
            label: name,
            link: <Link to="/sites/$name" params={{ name }} />,
            detail: <State state={state} />,
          }))}
        />
      ) : (
        <p className="text-muted-foreground">
          {managedSites.length ? text.noneToOpen : text.noSites}{" "}
          {isOwner && <TextLink link={<Link to="/sites/new" />}>{text.newSite}</TextLink>}
        </p>
      )}
      {sites.length > 0 && (
        <p>
          <TextLink
            link={<Link to="/sites" search={{ list: "all", filters: { organization: id } }} />}
          >
            {text.allOfThem(allSites)}
          </TextLink>
        </p>
      )}
    </Section>
  );
}

/** Whoever is new stands there to choose. Everybody else is typed. */
function Add({ onClose }: { readonly onClose: () => void }) {
  const { id, newcomers, isAdministrator, publicRegistration } = route.useLoaderData();
  const text = useWords(words);
  const { run } = useAction(addMember);
  const form = useForm<{
    who: string | null;
    email: string;
    role: OrganizationRole | null;
  }>({
    saved: { who: newcomers.length ? null : other, email: "", role: "member" },
    required: ({ who }) => ["who", "role", ...(who === other ? (["email"] as const) : [])],
    save: async ({ who, email, role }) => {
      return orRefuseForm(run)({
        organization: id,
        email: who === other || who === null ? email.trim() : who,
        role: role ?? "member",
      });
    },
  });
  return (
    <FormDialog
      form={form}
      title={text.invite}
      submit={text.send}
      done={text.invited}
      isOpen
      onOpenChange={onClose}
      needsPerson={{
        kind: "allow",
        consequence: publicRegistration
          ? text.addToWhy
          : isAdministrator
            ? text.addWhyAdministrator
            : text.addWhy,
      }}
    >
      {newcomers.length > 0 && (
        <RadioField
          label={text.addWho}
          choices={[
            ...newcomers.map(({ email, name }) => ({
              value: email,
              label: name ?? email,
              ...(name !== null && { hint: email }),
            })),
            { value: other, label: text.addOther },
          ]}
          {...form.field("who")}
        />
      )}
      {form.values.who === other && (
        <TextField label={text.address} type="email" {...form.field("email")} />
      )}
      <RadioField
        label={text.roleThere}
        choices={organizationRoles.map((value) => ({
          value,
          label: text.roles[value],
          hint: text.roleHints[value],
        }))}
        {...form.field("role")}
      />
    </FormDialog>
  );
}
