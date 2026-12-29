import { isOpenTo, labelOf } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import {
  Facts,
  Form,
  Loaded,
  Notice,
  Section,
  TextLink,
  toast,
  useFormat,
  type Action,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { AtSign, Ban, Download, Mail, Trash2, Undo2 } from "lucide-react";
import { useState } from "react";

import { useHistoryOf } from "../activity/use-history.tsx";
import { api } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { Show } from "../fields/show.tsx";
import { isBlank } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { backToList, wayOf } from "../lists/way.ts";
import { MoneyAbout } from "../money/about.tsx";
import { Notes } from "../notes/notes.tsx";
import { RecordsOf } from "../records/related.tsx";
import { editable, isSetBySite, useRecordForm } from "../records/use-record-form.ts";
import { saveOver } from "../saving/merge.ts";
import { useCan } from "../shell/me.ts";
import { usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useSite, useSiteLanguageName, type Collection } from "../shell/site.ts";
import { CustomerHistory } from "../shop/orders/customer-history.tsx";
import { OrdersOf } from "../shop/orders/of-person.tsx";
import { Access } from "./access.tsx";
import { ChangeAddress } from "./change-address.tsx";
import { downloadCopy } from "./copy.ts";
import { nameOfPerson, personQuery, refreshPeople, valuesOf, type Person } from "./data.ts";
import {
  languageField,
  useAbout,
  useHasLanguages,
  useOwnFields,
  useTitlesIn,
  type Accounts,
} from "./fields.ts";
import { GroupsOf } from "./groups.tsx";
import { PersonFields } from "./person-fields.tsx";
import { useFormsByEmail, useWhatStays } from "./what-stays.ts";
import { words } from "./words.ts";

/** Leads back to the list as somebody left it. */
function useBack() {
  const { people } = usePageNames();
  return {
    label: people,
    link: <Link to="/people" {...backToList("accounts")} />,
  };
}

export function PersonPage() {
  const { people } = usePageNames();
  const back = useBack();
  const { id } = getRouteApi("/studio/people/$id").useParams();
  const { accounts } = useSite();
  const query = useQuery({ ...personQuery(id), enabled: accounts !== null });
  if (!accounts) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  if (query.data) return <OnePerson key={id} person={query.data} accounts={accounts} />;
  return (
    <Page title={people} back={back}>
      <Loaded from={query}>{() => null}</Loaded>
    </Page>
  );
}

function OnePerson({ person, accounts }: { person: Person; accounts: Accounts }) {
  const { id, email, phone, hasAccount, joinedAt, hasSignedIn, createdAt, invitedAt } = person;
  const { blockedAt, sameMailbox } = person;
  const text = useWords(words);
  const { momentInside } = useFormat();
  const client = useQueryClient();
  const { collections, shop } = useSite();
  const languageName = useSiteLanguageName();
  const hasLanguages = useHasLanguages();
  const can = useCan();
  const canEdit = can("people.edit");
  const showHistory = !!shop && can("people.read") && can("payments.read") && can("orders.read");
  const name = nameOfPerson(person);
  const back = useBack();
  const saved = valuesOf(person);
  const titles = useTitlesIn(accounts, [saved]);

  const contact = useAbout(!hasSignedIn);
  const about = person.userId === undefined ? contact : {};
  const all = useOwnFields(accounts);
  const own = editable(all);
  const form = useRecordForm({
    fields: { ...own, ...about, ...languageField },
    saved,
    isWhole: () => hasAccount,
    send: async (_, values) => {
      const isSaved = await saveOver({
        saved,
        changes: values,
        version: person.version,
        send: (version) => api.call("accounts.change", { id, values, version }),
        readAgain: async () => {
          const theirs = await client.query({ ...personQuery(id), staleTime: 0 });
          return { values: valuesOf(theirs), version: theirs.version };
        },
      });
      if (!isSaved) return { problem: text.changedMeanwhile };
      await refreshPeople(client);
      return undefined;
    },
  });

  const { invite, block, remove, held } = useActions(person);
  const [isReaddressing, setIsReaddressing] = useState(false);
  const copy: Action = {
    label: text.copy,
    icon: <Download aria-hidden />,
    onAction: () => downloadCopy(person, text.fileUnavailable),
  };
  const address: Action = {
    label: text.address,
    icon: <AtSign aria-hidden />,
    onAction: () => setIsReaddressing(true),
  };
  const history = useHistoryOf({ kind: "person", collection: null, id, name });
  const { join } = accounts;
  const sayAccount = () => {
    if (join === null || join === "app") return null;
    if (blockedAt !== null) return text.blockedOn(momentInside(blockedAt));
    if (hasAccount)
      return joinedAt === null ? text.neverSignedIn : text.joined(momentInside(joinedAt));
    if (!email) return text.cantSignIn;
    return isOpenTo(join, email) ? text.canJoin : text.canInvite;
  };
  const account = sayAccount();

  const ids = wayOf("accounts")?.ids ?? [];
  const at = ids.indexOf(id);
  const beside = (label: string, other: string | undefined) =>
    at < 0 || other === undefined
      ? undefined
      : { label, link: <Link to="/people/$id" params={{ id: other }} /> };

  const read = {
    ...(!canEdit && { ...about, ...(hasLanguages && { language: languageOnly(text.language) }) }),
    ...Object.fromEntries(
      Object.entries(all).filter(([, field]) => !canEdit || isSetBySite(field)),
    ),
  };
  const shown = Object.entries(read).filter(([field]) => !isBlank(saved[field]));
  return (
    <Page
      title={name}
      back={back}
      facts={
        <span className="flex flex-wrap gap-x-4">
          <span>{text.addedOn(momentInside(createdAt))}</span>
          {account !== null && <span>{account}</span>}
          {joinedAt === null && invitedAt !== null && (
            <span>{text.invitedOn(momentInside(invitedAt))}</span>
          )}
          {person.userId && (
            <span>
              {text.userId} <bdi>{person.userId}</bdi>
            </span>
          )}
          {email && <TextLink link={<Anchor href={`mailto:${email}`} />}>{email}</TextLink>}
          {phone && (
            <TextLink link={<Anchor href={`tel:${phone.replaceAll(/[^\d+]/gu, "")}`} />}>
              <bdi dir="ltr">{phone}</bdi>
            </TextLink>
          )}
        </span>
      }
      actions={invite && joinedAt === null ? [invite] : []}
      more={[
        [
          ...(invite && joinedAt !== null ? [invite] : []),
          ...(canEdit && hasSignedIn && join !== "app" ? [address] : []),
        ],
        history,
        [
          ...(canEdit && block ? [block] : []),
          ...(can("people.export") ? [copy] : []),
          ...(canEdit ? [remove] : []),
        ],
      ]}
      beside={{
        previous: beside(text.previous, ids[at - 1]),
        next: beside(text.next, ids[at + 1]),
      }}
    >
      {showHistory && <CustomerHistory person={{ id, name }} />}
      <div className="grid max-w-2xl gap-4">
        {held && (
          <Notice
            tone="bad"
            title={held.why}
            actions={
              held.collection
                ? [
                    {
                      label: text.seeThem(held.collection.label),
                      link: (
                        <Link
                          to="/records/$collection"
                          params={{ collection: held.collection.name }}
                          search={{
                            list: "all",
                            filters: { accountId: { picked: [{ value: id, label: name }] } },
                          }}
                        />
                      ),
                    },
                  ]
                : []
            }
          >
            {null}
          </Notice>
        )}
        {!showHistory && <OrdersOf person={{ id, name }} />}
        <MoneyAbout
          about={{ accountId: id, withoutOrders: showHistory }}
          person={{ name: person.name, email }}
        />
        {join !== "app" && email && <MessagesFrom email={email} />}
        {collections
          .filter(({ owned, made }) => owned || (join === "app" && made === "form"))
          .map((collection) => (
            <RecordsOf
              key={collection.name}
              collection={collection}
              by={{ field: "accountId", id, title: name }}
            />
          ))}
        <Notes about={{ kind: "person", collection: null, id }} />
        <GroupsOf person={person} />
        {canEdit && (!person.userId || hasLanguages || Object.keys(own).length > 0) && (
          <Section title={text.details}>
            <Form form={form}>
              <PersonFields about={about} own={own} form={form} titles={titles} />
              {hasSignedIn && join !== "app" && (
                <p className="text-muted-foreground">{text.emailFixed}</p>
              )}
            </Form>
          </Section>
        )}
        {shown.length > 0 && (
          <Section title={canEdit ? text.notYours : text.details}>
            <Facts
              items={shown.map(([field, one]) => [
                labelOf(field, one),
                field === "language" && person.language ? (
                  languageName(person.language)
                ) : (
                  <Show key={field} field={one} value={saved[field]} titles={titles} />
                ),
              ])}
            />
          </Section>
        )}
        {sameMailbox.length > 0 && (
          <Section
            title={text.sameMailbox}
            {...(join !== "app" && { description: text.sameMailboxWhy })}
          >
            <ul className="grid gap-1.5">
              {sameMailbox.map((other) => (
                <li key={other.id}>
                  <TextLink link={<Link to="/people/$id" params={{ id: other.id }} />}>
                    {other.name ?? other.email}
                  </TextLink>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {join !== null && <Access accountId={id} name={name} hasAccount={hasAccount} />}
      </div>
      {isReaddressing && <ChangeAddress person={person} onClose={() => setIsReaddressing(false)} />}
    </Page>
  );
}

/** What somebody has sent with the forms of the website, by the address that they typed there. */
function MessagesFrom({ email }: { email: string }) {
  return useFormsByEmail().map(({ form, field }) => (
    <RecordsOf
      key={form.name}
      collection={form}
      by={{ field, isTyped: true, id: email, title: email }}
    />
  ));
}

const languageOnly = (label: string) => ({ kind: "text", label }) as const;

interface PersonActions {
  /** Only for somebody with an address, and by whoever may change people. */
  readonly invite: Action | undefined;
  /** Or lets them in again. Only where people sign in. */
  readonly block: Action | undefined;
  readonly remove: Action;
  /** Why they couldn't be deleted, and the records of theirs that have to go first. */
  readonly held: { readonly why: string; readonly collection: Collection | undefined } | undefined;
}

function useActions(person: Person): PersonActions {
  const { id, email, hasAccount, blockedAt, version, sameMailbox } = person;
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const canEdit = useCan()("people.edit");
  const { accounts, collections } = useSite();
  const whatStays = useWhatStays();
  const canSignIn = accounts !== null && accounts.join !== null && accounts.join !== "app";
  const [held, setHeld] = useState<PersonActions["held"]>();
  const name = nameOfPerson(person);
  return {
    held,
    invite:
      canSignIn && canEdit && email && blockedAt === null
        ? {
            label: text.invite,
            icon: <Mail aria-hidden />,
            onAction: async () => {
              await api.call("accounts.invite", { id });
              toast.success(text.invited(email));
              await refreshPeople(client);
            },
            asks: {
              kind: "send",
              question: text.inviteTitle(name),
              consequence: hasAccount ? text.inviteWhy(email) : text.inviteWhyNew(email),
              confirm: text.inviteConfirm,
            },
          }
        : undefined,
    block: !canSignIn
      ? undefined
      : blockedAt === null
        ? {
            label: text.block,
            icon: <Ban aria-hidden />,
            onAction: async () => {
              await api.call("accounts.block", { id, version });
              toast.success(text.blocked(name));
              await refreshPeople(client);
            },
            asks: {
              kind: "allow",
              question: text.blockTitle(name),
              consequence: [
                text.blockWhy,
                ...(sameMailbox.length
                  ? [
                      text.blockOthers(
                        sameMailbox.map(({ name, email }) => name ?? email).join(", "),
                      ),
                    ]
                  : []),
              ].join(" "),
              confirm: text.block,
            },
          }
        : {
            label: text.unblock,
            icon: <Undo2 aria-hidden />,
            onAction: async () => {
              await api.call("accounts.unblock", { id, version });
              toast.success(text.unblocked(name));
              await refreshPeople(client);
            },
            asks: {
              kind: "allow",
              question: text.unblockTitle(name),
              consequence: text.unblockWhy,
              confirm: text.unblock,
            },
          },
    remove: {
      label: text.delete,
      icon: <Trash2 aria-hidden />,
      onAction: async () => {
        try {
          await api.call("accounts.delete", { id, version });
        } catch (error) {
          if (!(error instanceof StaffRefusal)) throw error;
          const { message, collection } = error;
          setHeld({
            why: message,
            collection: collections.find(({ name }) => name === collection),
          });
          await refreshPeople(client);
          return;
        }
        toast.success(text.deleted(name));
        await navigate({
          to: "/people",
          search: wayOf("accounts")?.address ?? {},
          ignoreBlocker: true,
        });
        await refreshPeople(client);
      },
      asks: {
        kind: "delete",
        question: text.deleteTitle(name),
        consequence: [
          hasAccount ? text.deleteWhy : text.deleteWhyNoAccount,
          ...(accounts?.hasMemberships ? [text.membershipEnds] : []),
          ...whatStays,
        ].join(" "),
        confirm: text.delete,
      },
    },
  };
}
