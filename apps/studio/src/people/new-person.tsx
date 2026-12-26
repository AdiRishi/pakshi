import { CheckField, Form } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { api } from "../api.ts";
import { readText } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { wayOf } from "../lists/way.ts";
import { editable, startsOf, useRecordForm } from "../records/use-record-form.ts";
import { useCan } from "../shell/me.ts";
import { useNewOne, usePageNames } from "../shell/menu.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { Page } from "../shell/page.tsx";
import { useSite } from "../shell/site.ts";
import { refreshPeople } from "./data.ts";
import { languageField, useAbout, useOwnFields, type Accounts } from "./fields.ts";
import { PersonFields } from "./person-fields.tsx";
import { words } from "./words.ts";

export function NewPersonPage() {
  const { accounts } = useSite();
  const can = useCan();
  return accounts && accounts.join !== "app" && can("people.edit") ? (
    <NewPerson accounts={accounts} />
  ) : (
    <NotFound />
  );
}

function NewPerson({ accounts }: { accounts: Accounts }) {
  const text = useWords(words);
  const client = useQueryClient();
  const navigate = useNavigate();
  const { name } = getRouteApi("/studio/people/new").useSearch();
  const about = useAbout();
  const own = editable(useOwnFields(accounts));
  const fields = { ...own, ...about, ...languageField };
  const [invites, setInvites] = useState(accounts.join === "invited");
  const made = useRef<string>(undefined);
  const form = useRecordForm({
    fields,
    // Whoever has an address gets an account.
    isWhole: ({ email }) => Boolean(readText(email)?.trim()),
    saved: { ...startsOf(fields), ...(name !== undefined && { name }) },
    send: async (person) => {
      const { id } = await api.call("accounts.create", { person, invite: email !== undefined });
      made.current = id;
      await refreshPeople(client);
    },
  });
  const newOne = useNewOne();
  const names = usePageNames();
  /** Where the invitation goes, if there is one. */
  const email = (invites && readText(form.values["email"])?.trim()) || undefined;
  return (
    <Page
      title={newOne("people")}
      back={{
        label: names.people,
        link: <Link to="/people" search={wayOf("accounts")?.address ?? {}} />,
      }}
      saving={{
        isNew: true,
        ...(email !== undefined && {
          submit: text.addAndInvite,
          done: text.invited(email),
          needsPerson: { kind: "send", consequence: text.sendsTo(email) },
        }),
        onSaved: () => {
          if (made.current === undefined) return;
          navigate({
            to: "/people/$id",
            params: { id: made.current },
            replace: true,
            ignoreBlocker: true,
          }).catch(reportError);
        },
      }}
    >
      <div className="max-w-2xl">
        <Form form={form}>
          <PersonFields about={about} own={own} form={form} titles={[]} />
          {accounts.join !== null && (
            <CheckField
              label={text.tellThem}
              hint={text.tellThemHint}
              value={invites}
              onChange={setInvites}
            />
          )}
        </Form>
      </div>
    </Page>
  );
}
