import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { Ellipsis, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, type Answer } from "../api.ts";
import { IconButton } from "../components/button.tsx";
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
import { RecordsWhere } from "../records/related.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { Access } from "./access.tsx";
import { nameOfPerson, personQuery, useTitles } from "./data.ts";

const route = getRouteApi("/studio/people/$id");

export function PersonPage() {
  const { t } = useTranslation();
  const { id } = route.useParams();
  const { accounts } = useSite();
  const query = useQuery({ ...personQuery(id), enabled: accounts !== null });
  if (!accounts) return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  const back = { to: { to: "/people" }, label: t("people.title") } as const;
  if (query.data)
    return <Person key={id} person={query.data} fields={accounts.fields} back={back} />;
  return (
    <Page title={t("people.title")} back={back} width="text">
      {query.error ? (
        <LoadFailed error={query.error} retry={() => query.refetch()} />
      ) : (
        <Loading rows={5} />
      )}
    </Page>
  );
}

interface PersonProps {
  person: Answer<"accounts.open">;
  fields: NonNullable<ReturnType<typeof useSite>["accounts"]>["fields"];
  back: Parameters<typeof Page>[0]["back"];
}

function Person({ person, fields, back }: PersonProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const { collections } = useSite();
  const [isDeleting, setIsDeleting] = useState(false);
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
      note={t("people.sinceWhen", { when: formatMoment(person.createdAt, clock) })}
      actions={
        <Menu
          align="end"
          trigger={
            <IconButton label={t("common.more")}>
              <Ellipsis aria-hidden />
            </IconButton>
          }
        >
          <MenuItem onClick={() => setIsDeleting(true)}>
            <Trash2 aria-hidden />
            {t("people.delete")}
          </MenuItem>
        </Menu>
      }
    >
      <Section title={t("people.details")}>
        <ShowAll
          fields={{
            email: { kind: "text", format: "email", label: t("people.email") },
            ...fields,
          }}
          values={{ email: person.email, ...person.values }}
          titles={titles}
        />
      </Section>
      <Access accountId={person.id} name={nameOfPerson(person)} />
      <MoneyAbout about={{ accountId: person.id }} email={person.email} />
      {owned.map((collection) => (
        <RecordsWhere
          key={collection.name}
          collection={collection}
          where={{ accountId: person.id }}
        />
      ))}
      {isDeleting && (
        <DeletePerson
          id={person.id}
          name={nameOfPerson(person)}
          onClose={() => setIsDeleting(false)}
        />
      )}
    </Page>
  );
}

function DeletePerson({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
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
      description={t("people.deleteHelp")}
      action={t("people.delete")}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate()}
    />
  );
}
