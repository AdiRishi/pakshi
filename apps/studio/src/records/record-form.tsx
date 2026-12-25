import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { toasts } from "../components/toasts.tsx";
import type { Titles } from "../fields/describe.ts";
import { Page } from "../layout/page.tsx";
import type { Chosen } from "../people/choose-one.tsx";
import { ChoosePerson } from "../people/choose-person.tsx";
import { SavedForm } from "../saving/saved-form.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useCollection, type Collection } from "../shell/site.ts";
import { recordQuery, refreshRecords, type SavedRecord } from "./data.ts";

const route = getRouteApi("/studio/records/$collection/new");

export function NewRecordPage() {
  const { t } = useTranslation();
  const { collection: name } = route.useParams();
  const collection = useCollection(name);
  const navigate = useNavigate();
  if (!collection?.can.create) return <NotFound />;
  return (
    <Page
      title={t("records.newIn", { label: collection.label })}
      back={{
        to: { to: "/records/$collection", params: { collection: name } },
        label: collection.label,
      }}
      width="text"
    >
      <RecordForm
        key={name}
        collection={collection}
        titles={[]}
        onDone={(record) => {
          navigate({
            ...(record
              ? { to: "/records/$collection/$id", params: { collection: name, id: record.id } }
              : { to: "/records/$collection", params: { collection: name } }),
            ignoreBlocker: true,
          }).catch(reportError);
        }}
      />
    </Page>
  );
}

interface RecordFormProps {
  collection: Collection;
  /** Missing for a new one. */
  record?: SavedRecord;
  titles: Titles;
  onDone: (record?: SavedRecord) => void;
}

/** Fills in a record, a new one or one that is there. */
export function RecordForm({ collection, record, titles, onDone }: RecordFormProps) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const { name, fields } = collection;
  // The ID stays the same when somebody presses twice, so that nothing is saved twice.
  const [id] = useState(() => record?.id ?? crypto.randomUUID());
  const [owner, setOwner] = useState<Chosen>();
  return (
    <SavedForm
      collection={name}
      area="records"
      fields={fields}
      titles={titles}
      saved={record}
      save={(values, version) =>
        version === undefined
          ? api.call("records.create", {
              collection: name,
              id,
              values: { ...values, ...(owner && { accountId: owner.id }) },
            })
          : api.call("records.change", { collection: name, id, values, version })
      }
      readAgain={async () =>
        (await client.query({ ...recordQuery(name, id), staleTime: 0 })).record
      }
      onSaved={async (saved) => {
        await refreshRecords(client);
        toasts.add({ title: t("common.saved") });
        onDone(saved);
      }}
      onCancel={() => onDone(record)}
      {...(collection.owned &&
        !record && {
          first: {
            isMissing: !owner,
            show: (tried) => (
              <ChoosePerson
                chosen={owner}
                onChoose={setOwner}
                error={tried && !owner ? t("fields.required") : undefined}
              />
            ),
          },
        })}
    />
  );
}
