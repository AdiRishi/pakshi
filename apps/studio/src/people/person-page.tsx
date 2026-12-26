import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { AtSign, Ellipsis, Mail, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { ShowAll } from "../fields/show.tsx";
import { readText, readTexts } from "../fields/values.ts";
import { formatMoment } from "../format/dates.ts";
import { Page, Section } from "../layout/page.tsx";
import { MoneyAbout } from "../money/about.tsx";
import { RecordsOf } from "../records/related.tsx";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useSite, useSiteLanguageName, type Site } from "../shell/site.ts";
import { Access } from "./access.tsx";
import { ChangeAddress } from "./change-address.tsx";
import { nameOfPerson, personQuery, refreshPeople, useTitles, type Person } from "./data.ts";
import { PersonForm } from "./person-form.tsx";

const route = getRouteApi("/studio/people/$id");

export function PersonPage() {
  const { t } = useTranslation();
  const { id } = route.useParams();
  const { accounts } = useSite();
  const query = useQuery({ ...personQuery(id), enabled: accounts !== null });
  if (!accounts) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  const back = { to: { to: "/people" }, label: t("menu.people") } as const;
  if (query.data) return <OnePerson key={id} person={query.data} accounts={accounts} back={back} />;
  return (
    <Page title={t("menu.people")} back={back} width="text">
      {query.error ? (
        <LoadFailed error={query.error} retry={() => query.refetch()} />
      ) : (
        <Loading rows={5} />
      )}
    </Page>
  );
}

interface PersonProps {
  person: Person;
  accounts: NonNullable<Site["accounts"]>;
  back: Parameters<typeof Page>[0]["back"];
}

function OnePerson({ person, accounts, back }: PersonProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const { collections } = useSite();
  const languageName = useSiteLanguageName();
  const { hasAccount, joinedAt } = person;
  const howToJoin = accounts.join === "anyone" ? "people.canJoin" : "people.canInvite";
  const withoutAccount = t(person.email ? howToJoin : "people.cantSignIn");
  const joined =
    joinedAt === null
      ? t("people.neverSignedIn")
      : t("people.joined", { when: formatMoment(joinedAt, clock) });
  const { fields } = accounts;
  const can = useCan();
  const [isEditing, setIsEditing] = useState(false);
  const [asks, setAsks] = useState<"address" | "invite" | "delete">();
  const close = () => setAsks(undefined);
  const titles = useTitles(
    Object.entries(fields).flatMap(([name, field]) =>
      field.kind === "reference"
        ? (field.many ? readTexts(person.values[name]) : [readText(person.values[name]) ?? ""])
            .filter(Boolean)
            .map((id) => ({ collection: field.to, id }))
        : [],
    ),
  );
  const owned = collections.filter((collection) => collection.owned);
  return (
    <Page
      title={nameOfPerson(person)}
      back={back}
      width="text"
      note={[
        t("people.sinceWhen", { when: formatMoment(person.createdAt, clock) }),
        hasAccount ? joined : withoutAccount,
      ].join(" ")}
      actions={
        !isEditing &&
        can("people.edit") && (
          <>
            <Button icon={<Pencil aria-hidden />} onClick={() => setIsEditing(true)}>
              {t("common.change")}
            </Button>
            <Menu
              align="end"
              trigger={
                <IconButton label={t("common.more")}>
                  <Ellipsis aria-hidden />
                </IconButton>
              }
            >
              {person.email && (
                <MenuItem onClick={() => setAsks("invite")}>
                  <Mail aria-hidden />
                  {t("people.invite")}
                </MenuItem>
              )}
              {person.isEmailProven && (
                <MenuItem onClick={() => setAsks("address")}>
                  <AtSign aria-hidden />
                  {t("people.address")}
                </MenuItem>
              )}
              <MenuItem onClick={() => setAsks("delete")}>
                <Trash2 aria-hidden />
                {t("people.delete")}
              </MenuItem>
            </Menu>
          </>
        )
      }
    >
      <Section title={t("people.details")}>
        {isEditing ? (
          <PersonForm
            accounts={accounts}
            person={person}
            titles={titles}
            onDone={() => setIsEditing(false)}
          />
        ) : (
          <ShowAll
            fields={{
              email: { kind: "text", format: "email", label: t("people.email") },
              phone: { kind: "text", format: "phone", label: t("people.phone") },
              language: { kind: "text", label: t("people.language") },
              ...fields,
            }}
            values={{
              email: person.email,
              phone: person.phone,
              language: person.language && languageName(person.language),
              ...person.values,
            }}
            titles={titles}
          />
        )}
      </Section>
      <Access accountId={person.id} name={nameOfPerson(person)} />
      <MoneyAbout about={{ accountId: person.id }} {...(person.email && { email: person.email })} />
      {owned.map((collection) => (
        <RecordsOf
          key={collection.name}
          collection={collection}
          by={{ field: "accountId", id: person.id, title: nameOfPerson(person) }}
        />
      ))}
      {asks === "address" && <ChangeAddress person={person} onClose={close} />}
      {asks === "invite" && <InvitePerson person={person} onClose={close} />}
      {asks === "delete" && <DeletePerson person={person} onClose={close} />}
    </Page>
  );
}

interface AskProps {
  person: Person;
  onClose: () => void;
}

function InvitePerson({ person, onClose }: AskProps) {
  const { id, email, hasAccount } = person;
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const invite = useMutation({
    mutationFn: () => api.call("accounts.invite", { id }),
    onSuccess: async () => {
      await refreshPeople(client);
      toasts.add({ title: t("team.sent", { email }) });
      onClose();
    },
  });
  return (
    <FormDialog
      title={t("people.inviteTitle", { name: nameOfPerson(person) })}
      description={t(hasAccount ? "people.inviteHelp" : "people.inviteHelpNew", { email })}
      action={t("people.send")}
      pending={invite.isPending}
      problem={invite.error ? explain(invite.error) : undefined}
      onClose={onClose}
      onSubmit={() => invite.mutate()}
    />
  );
}

function DeletePerson({ person, onClose }: AskProps) {
  const { id } = person;
  const name = nameOfPerson(person);
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const explain = useExplain();
  const remove = useMutation({
    mutationFn: () => api.call("accounts.delete", { id }),
    onSuccess: async () => {
      toasts.add({ title: t("people.deleted", { name }) });
      await navigate({ to: "/people" });
      await client.invalidateQueries();
    },
  });
  return (
    <FormDialog
      title={t("people.deleteTitle", { name })}
      description={t(person.hasAccount ? "people.deleteHelp" : "people.deleteHelpNoAccount")}
      action={t("people.delete")}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate()}
    />
  );
}
