import { organizationRoles, type OrganizationRole } from "@repo/cloud-contract/organization-roles";
import {
  type Action,
  Facts,
  FormDialog,
  Mark,
  Notice,
  RadioField,
  Section,
  SelectField,
  TextLink,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import {
  Activity,
  KeyRound,
  Laptop,
  ShieldCheck,
  UserMinus,
  UserRound,
  UsersRound,
} from "lucide-react";
import { useAction } from "pakshi/react";
import { Fragment, useState } from "react";

import { useDeeds } from "../../deeds/words";
import { addMember, chooseAdministrator, remind, removeFromAll } from "../../pages/people";
import { translationOf, useWords } from "../../words";
import { useGrantWords } from "../account/grants";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { Row, Rows } from "../frame/rows";
import { orRefuseForm, orSay } from "../use-do";
import { useOpenPoints } from "./open-points";
import { useRoleActions } from "./roles";
import { words } from "./words";

const route = getRouteApi("/_app/people/$id");
const useName = () => route.useLoaderData({ select: ({ name, email }) => name ?? email });

/** Somebody with what they may do and where. After a removal, with what it couldn't end. */
export function Person() {
  const person = route.useLoaderData();
  const { id, email, isMe, isAdministrator, invited, removed } = person;
  const { consoleName } = useMe();
  const text = useWords(words);
  const choosing = useAction(chooseAdministrator);
  const name = useName();
  const [isRemoving, setIsRemoving] = useState(false);

  const administrator: Action = {
    label: isAdministrator ? text.endAdministrator : text.makeAdministrator,
    icon: <ShieldCheck aria-hidden />,
    onAction: async () => {
      await orSay(choosing.run)({ id, isOne: !isAdministrator });
    },
    asks: {
      kind: "allow",
      question: isAdministrator ? text.endAdministratorAsk(name) : text.makeAdministratorAsk(name),
      consequence: isAdministrator ? text.endAdministratorWhy : text.makeAdministratorWhy,
      confirm: isAdministrator ? text.endAdministrator : text.makeAdministrator,
    },
  };
  const canChange = !isMe && !removed;
  return (
    <Page
      title={isMe ? `${name} (${text.you})` : name}
      back={
        removed
          ? { label: text.removed, link: <Link to="/people/removed" /> }
          : { label: text.people, link: <Link to="/people" /> }
      }
      state={
        removed ? (
          <Mark tone={removed.open ? "waiting" : "neutral"}>{text.isRemoved}</Mark>
        ) : (
          invited && <Mark tone="waiting">{text.notYet}</Mark>
        )
      }
      facts={person.name === null ? undefined : email}
      more={[
        [
          {
            label: text.activity,
            icon: <Activity aria-hidden />,
            link: <Link to="/activity" search={{ q: email }} />,
          },
          ...(canChange ? [administrator] : []),
        ],
        canChange
          ? [
              {
                label: `${text.remove(consoleName)}…`,
                icon: <UserMinus aria-hidden />,
                onAction: () => setIsRemoving(true),
              },
            ]
          : [],
      ]}
    >
      <div className="grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-4">
        {removed ? (
          <Removed />
        ) : (
          <>
            {invited && <Invited invited={invited} />}
            <Access />
            <WaysIn />
          </>
        )}
        <Others />
      </div>
      {isRemoving && <Remove onClose={() => setIsRemoving(false)} />}
    </Page>
  );
}

function Invited({
  invited: { at, by },
}: {
  readonly invited: { readonly at: Date; readonly by: string | null };
}) {
  const { id, email } = route.useLoaderData();
  const text = useWords(words);
  const { momentInside } = useFormat();
  const { run } = useAction(remind);
  const when = momentInside(at.getTime());
  return (
    <Notice
      tone="waiting"
      title={by === null ? text.invitedAt(when) : text.invitedBy(by, when)}
      actions={[
        {
          label: text.inviteAgain,
          onAction: async () => {
            await orSay(run)({ id });
            toast.success(text.invited);
          },
          asks: {
            kind: "send",
            question: text.inviteAgainAsk(email),
            consequence: text.inviteAgainWhy,
            confirm: text.inviteAgain,
          },
        },
      ]}
    >
      {text.invitedWhy(email)}
    </Notice>
  );
}

/** The roles that somebody has, each with what it lets them do and with the sites that it is for. */
function Access() {
  const { organizations, isAdministrator, isMe, invited, allSites, otherOrganizations } =
    route.useLoaderData();
  const text = useWords(words);
  const name = useName();
  const actionsFor = useRoleActions();
  const [isAdding, setIsAdding] = useState(false);
  const sites = isAdministrator
    ? allSites
    : organizations.reduce((count, organization) => count + organization.sites.length, 0);
  return (
    <Section
      title={text.access}
      description={
        isAdministrator || organizations.length
          ? (invited ? text.willReach : text.canReach)(sites)
          : text.canReachNothing
      }
      action={
        otherOrganizations.length
          ? { label: text.addTo, onAction: () => setIsAdding(true) }
          : undefined
      }
    >
      {(isAdministrator || organizations.length > 0) && (
        <Rows label={text.access}>
          {isAdministrator && (
            <Row
              icon={<ShieldCheck />}
              title={text.roles.administrator}
              detail={text.may.administrator}
              end={text.everySite}
            />
          )}
          {organizations.map(({ membership, id, name: organization, role, sites }) => {
            const { change, leave } = actionsFor({
              id: membership,
              who: name,
              role,
              organization: { id, name: organization },
              isMe,
            });
            return (
              <Row
                key={id}
                icon={<UsersRound />}
                title={organization}
                link={<Link to="/organizations/$id" params={{ id }} />}
                detail={
                  <>
                    <p>{text.may[role]}</p>
                    <p>{sites.length ? <SiteLinks names={sites} /> : text.noSites}</p>
                  </>
                }
                end={text.roles[role]}
                more={{ label: text.actionsFor(organization), groups: [[change], [leave]] }}
              />
            );
          })}
        </Rows>
      )}
      {isAdding && <AddTo onClose={() => setIsAdding(false)} />}
    </Section>
  );
}

const mostNames = 6;

function SiteLinks({ names }: { readonly names: readonly string[] }) {
  const text = useWords(words);
  return (
    <>
      {names.slice(0, mostNames).map((name, at) => (
        <Fragment key={name}>
          {at > 0 && ", "}
          <TextLink link={<Link to="/sites/$name" params={{ name }} />}>{name}</TextLink>
        </Fragment>
      ))}
      {names.length > mostNames && ` ${text.andMore(names.length - mostNames)}`}
    </>
  );
}

function AddTo({ onClose }: { readonly onClose: () => void }) {
  const { email, otherOrganizations } = route.useLoaderData();
  const text = useWords(words);
  const { run } = useAction(addMember);
  const [only] = otherOrganizations;
  const form = useForm<{ organization: string | null; role: OrganizationRole | null }>({
    saved: {
      organization: otherOrganizations.length === 1 ? (only?.id ?? null) : null,
      role: "member",
    },
    required: ["organization", "role"],
    save: async ({ organization, role }) =>
      orRefuseForm(run)({ organization: organization ?? "", email, role: role ?? "member" }),
  });
  return (
    <FormDialog
      form={form}
      title={text.addToTitle(useName())}
      submit={text.send}
      done={text.invited}
      isOpen
      onOpenChange={onClose}
      needsPerson={{ kind: "allow", consequence: text.addToWhy }}
    >
      <SelectField
        label={text.organization}
        choices={otherOrganizations.map(({ id, name }) => ({ value: id, label: name }))}
        {...form.field("organization")}
      />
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

/** What works for them without a sign-in in the browser. */
function WaysIn() {
  const { computers, keys } = route.useLoaderData();
  const text = useWords(words);
  const describe = useGrantWords();
  const { momentInside } = useFormat();
  if (!computers.length && !keys.length) return null;
  const used = (at: Date | null) =>
    at === null ? text.neverUsed : text.lastUsed(momentInside(at.getTime()));
  return (
    <Section title={text.waysIn} description={text.waysInWhy}>
      <Rows label={text.waysIn}>
        {computers.map(({ id, computer, usedAt, grant }) => (
          <Row
            key={id}
            icon={<Laptop />}
            title={computer}
            detail={describe(grant).theirs}
            end={used(usedAt)}
          />
        ))}
        {keys.map(({ id, name, usedAt, project }) => (
          <Row
            key={id}
            icon={<KeyRound />}
            title={name}
            detail={text.keyOf(project)}
            end={used(usedAt)}
          />
        ))}
      </Rows>
    </Section>
  );
}

function Removed() {
  const { id, removed, known, staying } = route.useLoaderData();
  const text = useWords(words);
  const describe = useDeeds();
  const describeOpen = useOpenPoints();
  const { momentInside } = useFormat();
  const { run } = useAction(removeFromAll);
  if (!removed) return null;
  return (
    <>
      <Notice
        tone={removed.open ? "waiting" : "good"}
        title={text.removedBy(removed.by, momentInside(removed.at.getTime()))}
        actions={
          removed.open
            ? [
                {
                  label: text.tryAgain,
                  onAction: async () => {
                    await orSay(run)({ id });
                    toast.success(text.triedAgain);
                  },
                },
              ]
            : []
        }
      >
        {removed.open ? (
          <>
            <p>{text.stillOpenWhy}</p>
            <ul className="list-disc ps-4">
              {describeOpen(removed.open).map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
          </>
        ) : (
          text.allDoneWhy
        )}
      </Notice>
      <Section title={text.knows} description={known.length ? text.knowsWhy : text.knowsNothing}>
        {known.length > 0 && (
          <Rows label={text.knows}>
            {known.map((deed) => (
              <Row
                key={deed.id}
                icon={<KeyRound />}
                title={describe(deed)}
                {...(deed.project !== null && {
                  link: <Link to="/sites/$name" params={{ name: deed.project }} />,
                })}
              />
            ))}
          </Rows>
        )}
      </Section>
      {staying.length > 0 && (
        <Section title={text.staying} description={text.stayingWhy}>
          <Rows label={text.staying}>
            {staying.map(({ email, project, why }) => (
              <Row
                key={`${email} ${project}`}
                icon={<UserRound />}
                title={email}
                detail={translationOf(text.stays, why)?.(project) ?? `${project} · ${why}`}
              />
            ))}
          </Rows>
        </Section>
      )}
    </>
  );
}

/** A removal is about one person, so somebody has to look at these too. */
function Others() {
  const { sameMailbox } = route.useLoaderData();
  const text = useWords(words);
  if (!sameMailbox.length) return null;
  return (
    <Section title={text.sameMailbox} description={text.sameMailboxWhy}>
      <Rows label={text.sameMailbox}>
        {sameMailbox.map(({ id, name }) => (
          <Row
            key={id}
            icon={<UserRound />}
            title={name}
            link={<Link to="/people/$id" params={{ id }} />}
          />
        ))}
      </Rows>
    </Section>
  );
}

function Remove({ onClose }: { readonly onClose: () => void }) {
  const { id, organizations, isAdministrator, computers, keys, known } = route.useLoaderData();
  const { consoleName } = useMe();
  const text = useWords(words);
  const describe = useDeeds();
  const { run } = useAction(removeFromAll);
  const name = useName();
  const form = useForm({ saved: {}, save: async () => orRefuseForm(run)({ id }) });
  const list = (items: readonly string[]) =>
    items.length > 0 && (
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    );
  return (
    <FormDialog
      form={form}
      title={text.removeAsk(name, consoleName)}
      description={text.removeFirst}
      submit={text.remove(consoleName)}
      done={text.removeDone(name)}
      isOpen
      onOpenChange={onClose}
      needsPerson={{ kind: "delete", consequence: text.removeWhy }}
    >
      <Facts
        items={[
          [
            text.ends,
            list([
              ...(isAdministrator ? [text.roles.administrator] : []),
              ...organizations.map((organization) =>
                text.roleIn[organization.role](organization.name),
              ),
              ...computers.map(({ computer }) => text.computerOf(computer)),
              ...keys.map((key) => text.keyCalled(key.name, key.project)),
            ]) || text.endsNothing,
          ],
          [text.knows, list(known.map(describe)) || text.knowsNothing],
        ]}
      />
    </FormDialog>
  );
}
