import type { Fields } from "@repo/definition";
import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { toasts } from "../components/toasts.tsx";
import type { Titles } from "../fields/describe.ts";
import { Fixed } from "../fields/edit.tsx";
import type { Values } from "../fields/values.ts";
import { Page } from "../layout/page.tsx";
import { SavedForm } from "../saving/saved-form.tsx";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useSite, useSiteLanguageName, type Site } from "../shell/site.ts";
import { personQuery, refreshPeople, type Person } from "./data.ts";

type Accounts = NonNullable<Site["accounts"]>;

/** The languages by their names, because a select shows its options as they are. */
function useLanguages() {
  const { languages } = useSite();
  const nameOf = useSiteLanguageName();
  return {
    names: languages.map(nameOf),
    nameOf: (tag: string | null) => tag && nameOf(tag),
    /** What somebody chose, as the server knows it. */
    withTag: ({ language, ...values }: Values): Values =>
      language === undefined
        ? values
        : { ...values, language: languages.find((tag) => nameOf(tag) === language) ?? null },
  };
}

/**
 * What every person has, and the site's own fields. `visitor` is about the person, so staff can change
 * those too. Only `changeNeeds` keeps one from somebody on the staff.
 */
function useFields({ fields }: Accounts, hasEmail: boolean): Fields {
  const { t } = useTranslation();
  const can = useCan();
  const { names } = useLanguages();
  const optional = true;
  return {
    ...(hasEmail && {
      email: { kind: "text", format: "email", label: t("people.email"), optional },
    }),
    name: { kind: "text", label: t("listing.name"), optional, maxLength: 200 },
    phone: { kind: "text", format: "phone", label: t("people.phone"), optional },
    ...(names.length > 1 && {
      language: { kind: "select", options: names, label: t("people.language"), optional },
    }),
    ...Object.fromEntries(
      Object.entries(fields).map(([name, field]) => {
        const needed = "changeNeeds" in field ? field.changeNeeds : undefined;
        const mayChange = needed === undefined || can(needed);
        return [name, { ...field, staff: mayChange ? "edit" : "read" }];
      }),
    ),
  };
}

export function NewPersonPage() {
  const { accounts } = useSite();
  return accounts ? <NewPerson accounts={accounts} /> : <NotFound />;
}

function NewPerson({ accounts }: { accounts: Accounts }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const fields = useFields(accounts, true);
  const { withTag } = useLanguages();
  const { name } = getRouteApi("/studio/people/new").useSearch();
  const [invites, setInvites] = useState(accounts.join === "invited");
  return (
    <Page
      title={t("people.add")}
      back={{ to: { to: "/people" }, label: t("menu.people") }}
      width="text"
    >
      <SavedForm<Person>
        collection="accounts"
        area="accounts"
        fields={fields}
        titles={[]}
        starts={name === undefined ? {} : { name }}
        save={(person) =>
          api.call("accounts.create", {
            person: withTag(person),
            invite: invites && Boolean(person["email"]),
          })
        }
        onSaved={async ({ id, email }) => {
          await refreshPeople(client);
          toasts.add({ title: invites && email ? t("team.sent", { email }) : t("common.saved") });
          await navigate({ to: "/people/$id", params: { id }, ignoreBlocker: true });
        }}
        onCancel={() => {
          navigate({ to: "/people", ignoreBlocker: true }).catch(reportError);
        }}
      >
        <Checkbox
          label={t("people.tellThem")}
          help={t("people.tellThemHelp")}
          checked={invites}
          onChange={setInvites}
        />
      </SavedForm>
    </Page>
  );
}

interface PersonFormProps {
  accounts: Accounts;
  person: Person;
  titles: Titles;
  onDone: () => void;
}

/** Changes what the site keeps about somebody. */
export function PersonForm({ accounts, person, titles, onDone }: PersonFormProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { id, email, isEmailProven } = person;
  const { nameOf, withTag } = useLanguages();
  const withAll = (one: Person) => {
    const { email, name, phone, language } = one;
    const values = { ...one.values, email, name, phone, language: nameOf(language) };
    return { ...one, values };
  };
  return (
    <SavedForm
      collection="accounts"
      area="accounts"
      fields={useFields(accounts, !isEmailProven)}
      titles={titles}
      saved={withAll(person)}
      save={async (values, version = person.version) =>
        withAll(await api.call("accounts.change", { id, values: withTag(values), version }))
      }
      readAgain={async () => withAll(await client.query({ ...personQuery(id), staleTime: 0 }))}
      onSaved={async () => {
        await refreshPeople(client);
        toasts.add({ title: t("common.saved") });
        onDone();
      }}
      onCancel={onDone}
      {...(isEmailProven && {
        first: {
          isMissing: false,
          show: () => (
            <Fixed label={t("people.email")} why={t("people.emailFixed")}>
              {email}
            </Fixed>
          ),
        },
      })}
    />
  );
}
