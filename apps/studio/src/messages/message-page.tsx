import type { Fields } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { Check, Ellipsis, Reply, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Actions } from "../actions/panel.tsx";
import { api, type Answer } from "../api.ts";
import { Button, buttonClass, IconButton } from "../components/button.tsx";
import { Mark } from "../components/mark.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { nameOf, useDescribe } from "../fields/describe.ts";
import { ShowAll } from "../fields/show.tsx";
import { readItems, readText, type Values } from "../fields/values.ts";
import { formatMoment } from "../format/dates.ts";
import { Page } from "../layout/page.tsx";
import { recordQuery, refreshRecords } from "../records/data.ts";
import { DeleteRecord, WasDeleted } from "../records/record-page.tsx";
import { useMe } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useCollection, useSite, type Collection } from "../shell/site.ts";

const route = getRouteApi("/studio/messages/$form/$id");

export function MessagePage() {
  const { form, id } = route.useParams();
  const collection = useCollection(form);
  const query = useQuery({ ...recordQuery(form, id), enabled: collection !== undefined });
  if (collection?.made !== "form") return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  const back = {
    to: { to: "/messages/$form", params: { form } },
    label: collection.label,
  } as const;
  if (!query.data)
    return (
      <Page title={collection.label} back={back}>
        {query.error ? (
          <LoadFailed error={query.error} retry={() => query.refetch()} />
        ) : (
          <Loading rows={4} />
        )}
      </Page>
    );
  return <Message key={id} collection={collection} opened={query.data} back={back} />;
}

/** Where the answer goes: the first email address that the visitor wrote. */
const addressIn = (fields: Fields, values: Values) => {
  const field = Object.entries(fields).find(
    ([name, one]) => one.kind === "text" && one.format === "email" && readText(values[name]),
  );
  return field && readText(values[field[0]]);
};

interface MessageProps {
  collection: Collection;
  opened: Answer<"records.open">;
  back: Parameters<typeof Page>[0]["back"];
}

function Message({ collection, opened: { record, titles }, back }: MessageProps) {
  const { t } = useTranslation();
  const { name: site } = useSite();
  const me = useMe();
  const clock = useClock();
  const client = useQueryClient();
  const explain = useExplain();
  const describe = useDescribe();
  const [isDeleting, setIsDeleting] = useState(false);
  const { answers: _, ...fields } = collection.fields;
  const { handled } = record;
  const isDeleted = record.deletedAt !== null;

  const mark = useMutation({
    mutationFn: (isHandled: boolean) =>
      api.call("records.mark_handled", {
        collection: collection.name,
        id: record.id,
        handled: isHandled,
      }),
    onSuccess: async ({ handled: now }, isHandled) => {
      await refreshRecords(client);
      const isFirst = !now || now.by === me.name;
      toasts.add({
        title: isFirst
          ? t(isHandled ? "messages.isHandled" : "messages.isNew")
          : t("messages.wasHandled", { name: now.by }),
      });
    },
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });

  const to = addressIn(fields, record.values);
  const quoted = Object.entries(fields)
    .flatMap(([name, field]) => {
      const text = describe(field, record.values[name], titles);
      return text ? [`> ${nameOf(name, field)}: ${text.replaceAll("\n", "\n> ")}`] : [];
    })
    .join("\n");
  const subject = t("messages.subject", { form: collection.label, site });
  const mail = `mailto:${encodeURIComponent(to ?? "")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`\n\n${quoted}`)}`;

  return (
    <Page
      title={record.title || t("common.untitled")}
      back={back}
      note={t("messages.sentOn", { when: formatMoment(record.createdAt, clock) })}
      actions={
        !isDeleted && (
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
              {t("common.delete")}
            </MenuItem>
          </Menu>
        )
      }
    >
      {isDeleted && (
        <WasDeleted collection={collection} record={record} onErase={() => setIsDeleting(true)} />
      )}
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        {!isDeleted && (
          <aside
            aria-label={t("actions.title")}
            className="grid gap-3 lg:sticky lg:top-8 lg:order-2"
          >
            {handled && (
              <p>
                <Mark tone="good">
                  {t("messages.handledOn", {
                    name: handled.by,
                    when: formatMoment(handled.at, clock),
                  })}
                </Mark>
              </p>
            )}
            <div className="flex flex-wrap gap-2 lg:flex-col">
              {to && (
                <a
                  href={mail}
                  className={buttonClass({ variant: handled ? "secondary" : "primary" })}
                >
                  <Reply aria-hidden />
                  {t("messages.answer")}
                </a>
              )}
              <Button
                variant={to || handled ? "secondary" : "primary"}
                icon={!handled && <Check aria-hidden />}
                pending={mark.isPending}
                onClick={() => mark.mutate(!handled)}
              >
                {t(handled ? "messages.markNew" : "messages.markHandled")}
              </Button>
            </div>
            {to && !handled && (
              <p className="text-muted-foreground text-sm text-pretty">
                {t("messages.answerHelp")}
              </p>
            )}
            <Actions
              collection={collection}
              area="records"
              id={record.id}
              values={record.values}
              available={record.actions}
              titles={titles}
              onDone={() => refreshRecords(client)}
            />
          </aside>
        )}
        <div className="max-w-[52rem] min-w-0">
          <ShowAll fields={fields} values={record.values} titles={titles} />
          <StaffAnswers values={record.values} collection={collection} />
        </div>
      </div>
      {isDeleting && (
        <DeleteRecord
          collection={collection}
          id={record.id}
          title={record.title}
          forever={isDeleted}
          onClose={() => setIsDeleting(false)}
        />
      )}
    </Page>
  );
}

/** The answers to the questions that staff added, each beside its question as it was asked. */
function StaffAnswers({ collection, values }: { collection: Collection; values: Values }) {
  const answers = readItems(values.answers);
  if (!collection.fields.answers || !answers.length) return null;
  return (
    <dl className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-[minmax(7rem,11rem)_minmax(0,1fr)]">
      {answers.map((item) => (
        <div key={item.id} className="grid gap-0.5 sm:contents">
          <dt className="text-muted-foreground">{readText(item.question)}</dt>
          <dd className="min-w-0 whitespace-pre-line">{readText(item.answer)}</dd>
        </div>
      ))}
    </dl>
  );
}
