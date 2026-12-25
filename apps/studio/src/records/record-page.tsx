import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Actions } from "../actions/panel.tsx";
import { api, type Answer } from "../api.ts";
import { Button, IconButton } from "../components/button.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { Loading, LoadFailed, Notice } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { linkClass, ShowAll } from "../fields/show.tsx";
import { isBlank } from "../fields/values.ts";
import { formatMoment } from "../format/dates.ts";
import { Detail, Details } from "../layout/details.tsx";
import { Page } from "../layout/page.tsx";
import { MoneyAbout } from "../money/about.tsx";
import { nameOfPerson } from "../people/data.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useCollection, type Collection } from "../shell/site.ts";
import { recordQuery, refreshRecords } from "./data.ts";
import { RecordForm } from "./record-form.tsx";
import { Related } from "./related.tsx";

const route = getRouteApi("/studio/records/$collection/$id");

export function RecordPage() {
  const { collection: name, id } = route.useParams();
  const collection = useCollection(name);
  const query = useQuery({ ...recordQuery(name, id), enabled: collection !== undefined });
  if (collection?.made !== "records") return <NotFound />;
  if (query.error instanceof StaffRefusal && query.error.code === "not_found") return <NotFound />;
  const back = {
    to: { to: "/records/$collection", params: { collection: name } },
    label: collection.label,
  } as const;
  if (!query.data)
    return (
      <Page title={collection.label} back={back}>
        {query.error ? (
          <LoadFailed error={query.error} retry={() => query.refetch()} />
        ) : (
          <Loading rows={5} />
        )}
      </Page>
    );
  return <Record key={id} collection={collection} opened={query.data} back={back} />;
}

interface RecordProps {
  collection: Collection;
  opened: Answer<"records.open">;
  back: Parameters<typeof Page>[0]["back"];
}

function Record({ collection, opened: { record, titles }, back }: RecordProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const client = useQueryClient();
  const [isEditing, setIsEditing] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const isDeleted = record.deletedAt !== null;
  // Nobody can fill in an empty one there.
  const shown = collection.can.change
    ? collection.fields
    : Object.fromEntries(
        Object.entries(collection.fields).filter(([name]) => !isBlank(record.values[name])),
      );
  const hasPanel = !isEditing && !isDeleted && record.actions.length > 0;

  return (
    <Page
      title={record.title || t("common.untitled")}
      back={back}
      note={t("records.addedOn", { when: formatMoment(record.createdAt, clock) })}
      actions={
        !isEditing &&
        !isDeleted && (
          <>
            {collection.can.change && (
              <Button icon={<Pencil aria-hidden />} onClick={() => setIsEditing(true)}>
                {t("common.change")}
              </Button>
            )}
            {collection.can.delete && (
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
            )}
          </>
        )
      }
    >
      {isDeleted && (
        <WasDeleted collection={collection} record={record} onErase={() => setIsDeleting(true)} />
      )}
      <div
        className={
          hasPanel ? "grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start" : undefined
        }
      >
        {hasPanel && (
          <aside className="lg:sticky lg:top-8 lg:order-2" aria-label={t("actions.title")}>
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
          {isEditing ? (
            <RecordForm
              collection={collection}
              record={record}
              titles={titles}
              onDone={() => setIsEditing(false)}
            />
          ) : (
            <>
              <ShowAll fields={shown} values={record.values} titles={titles} />
              {record.account && (
                <div className="mt-3">
                  <Details>
                    <Detail label={t("records.account")}>
                      <Link
                        to="/people/$id"
                        params={{ id: record.account.id }}
                        className={linkClass}
                      >
                        {nameOfPerson(record.account)}
                      </Link>
                    </Detail>
                  </Details>
                </div>
              )}
              <div className="mt-10 empty:hidden">
                <MoneyAbout about={{ record: { collection: collection.name, id: record.id } }} />
              </div>
              <Related collection={collection.name} id={record.id} />
            </>
          )}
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

interface WasDeletedProps {
  collection: Collection;
  record: Answer<"records.open">["record"];
  onErase: () => void;
}

/** Says that it was deleted, with the way back and the way out for good. */
export function WasDeleted({ collection, record, onErase }: WasDeletedProps) {
  const { t } = useTranslation();
  const clock = useClock();
  return (
    <div className="mb-6">
      <Notice
        action={
          collection.can.delete && (
            <>
              <BringBack collection={collection.name} id={record.id} />
              <Button onClick={onErase}>{t("records.deleteForever")}</Button>
            </>
          )
        }
      >
        {t("records.isDeleted", { when: formatMoment(record.deletedAt ?? 0, clock) })}
      </Notice>
    </div>
  );
}

function BringBack({ collection, id }: { collection: string; id: string }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  const bring = useMutation({
    mutationFn: () => api.call("records.bring_back", { collection, id }),
    onSuccess: async () => {
      await refreshRecords(client);
      toasts.add({ title: t("common.isBack") });
    },
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <Button pending={bring.isPending} onClick={() => bring.mutate()}>
      {t("common.bringBack")}
    </Button>
  );
}

interface DeleteRecordProps {
  collection: Collection;
  id: string;
  title: string;
  /** Somebody deleted it before, and nothing of it is kept now. */
  forever?: boolean;
  onClose: () => void;
}

export function DeleteRecord({
  collection,
  id,
  title,
  forever = false,
  onClose,
}: DeleteRecordProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const navigate = useNavigate();
  const explain = useExplain();
  const remove = useMutation({
    mutationFn: () => api.call("records.delete", { collection: collection.name, id, forever }),
    onSuccess: async () => {
      toasts.add({ title: t("common.deleted") });
      if (collection.made === "form")
        await navigate({ to: "/messages/$form", params: { form: collection.name } });
      else
        await navigate({
          to: "/records/$collection",
          params: { collection: collection.name },
        });
      await refreshRecords(client);
    },
  });
  return (
    <FormDialog
      title={t(forever ? "records.deleteForeverTitle" : "common.deleteTitle", {
        title: title || t("common.untitled"),
      })}
      description={t(forever ? "records.deleteForeverHelp" : "records.deleteHelp")}
      action={t(forever ? "records.deleteForever" : "common.delete")}
      danger
      pending={remove.isPending}
      problem={remove.error ? explain(remove.error) : undefined}
      onClose={onClose}
      onSubmit={() => remove.mutate()}
    />
  );
}
