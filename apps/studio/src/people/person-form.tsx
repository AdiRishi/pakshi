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
import { Page } from "../layout/page.tsx";
import { SavedForm } from "../saving/saved-form.tsx";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useSite, type Site } from "../shell/site.ts";
import { personQuery, refreshPeople, type Person } from "./data.ts";

type Accounts = NonNullable<Site["accounts"]>;

/**
 * The name and the site's own fields. `visitor` is about the person, so staff can change those too.
 * Only `changeNeeds` keeps one from somebody on the staff.
 */
function useFields({ fields }: Accounts): Fields {
  const { t } = useTranslation();
  const can = useCan();
  return {
    name: { kind: "text", label: t("listing.name"), optional: true, maxLength: 200 },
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
  const fields = useFields(accounts);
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
        fields={{ email: { kind: "text", format: "email", label: t("people.email") }, ...fields }}
        titles={[]}
        starts={name === undefined ? {} : { name }}
        save={(person) => api.call("accounts.create", { person, invite: invites })}
        onSaved={async ({ id, email }) => {
          await refreshPeople(client);
          toasts.add({ title: invites ? t("team.sent", { email }) : t("common.saved") });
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
  const { id, email } = person;
  const withName = (one: Person) => ({ ...one, values: { ...one.values, name: one.name } });
  return (
    <SavedForm
      collection="accounts"
      area="accounts"
      fields={useFields(accounts)}
      titles={titles}
      saved={withName(person)}
      save={async (values, version = person.version) =>
        withName(await api.call("accounts.change", { id, values, version }))
      }
      readAgain={async () => withName(await client.query({ ...personQuery(id), staleTime: 0 }))}
      onSaved={async () => {
        await refreshPeople(client);
        toasts.add({ title: t("common.saved") });
        onDone();
      }}
      onCancel={onDone}
      first={{
        isMissing: false,
        show: () => (
          <Fixed label={t("people.email")} why={t("people.emailFixed")}>
            {email}
          </Fixed>
        ),
      }}
    />
  );
}
