import { startOf } from "@repo/definition";
import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { getRouteApi } from "@tanstack/react-router";
import { useEffect, useRef, useState, type SubmitEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button } from "../components/button.tsx";
import { focusProblem } from "../components/dialog.tsx";
import { LeaveGuard } from "../components/leave-guard.tsx";
import { Alert } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { applyChange } from "../fields/change.ts";
import { nameOf, type Titles } from "../fields/describe.ts";
import { FieldList } from "../fields/edit.tsx";
import { byPath, EditingProvider, problemsOf, type Editing } from "../fields/editing.ts";
import type { Values } from "../fields/values.ts";
import { Page } from "../layout/page.tsx";
import type { Chosen } from "../people/choose-one.tsx";
import { ChoosePerson } from "../people/choose-person.tsx";
import { Clashes } from "../saving/clashes.tsx";
import { clashesOf, isSame, unsaved } from "../saving/merge.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useCollection, useSite, type Collection } from "../shell/site.ts";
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

/** What the fields of a new record have. The site itself fills in what nobody may change. */
const startingValues = ({ fields }: Collection): Values =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) =>
      "readOnly" in field && field.readOnly ? [] : [[name, startOf(field)] as const],
    ),
  );

/** Fills in a record. It is saved when somebody says so, because others act on it at once. */
export function RecordForm({ collection, record, titles, onDone }: RecordFormProps) {
  const { t } = useTranslation();
  const { languages } = useSite();
  const client = useQueryClient();
  const explain = useExplain();
  const form = useRef<HTMLFormElement>(null);
  // The ID stays the same when somebody presses twice, so that nothing is saved twice.
  const [id] = useState(() => record?.id ?? crypto.randomUUID());
  const [base, setBase] = useState(record);
  const [edits, setEdits] = useState<Values>({});
  const [owner, setOwner] = useState<Chosen>();
  const needsOwner = collection.owned && !record;
  const [tries, setTries] = useState(0);
  const [clash, setClash] = useState<{ theirs: SavedRecord; keys: readonly string[] }>();
  const [start] = useState(() => startingValues(collection));
  const saved = base?.values ?? start;
  const mine = unsaved(edits, saved);
  // A file can arrive long after this page was drawn.
  const latest = useRef(saved);
  useEffect(() => {
    latest.current = saved;
  }, [saved]);

  const save = useMutation({
    mutationFn: async (values: Values): Promise<SavedRecord | undefined> => {
      const { name } = collection;
      if (!base) return api.call("records.create", { collection: name, id, values });
      const change = { collection: name, id, values };
      try {
        return await api.call("records.change", { ...change, version: base.version });
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        const { record: theirs } = await client.query({
          ...recordQuery(name, id),
          staleTime: 0,
        });
        const keys = clashesOf(base.values, values, theirs.values);
        setBase(theirs);
        if (keys.length) {
          setClash({ theirs, keys });
          return undefined;
        }
        return api.call("records.change", { ...change, version: theirs.version });
      }
    },
    onSuccess: async (record) => {
      if (!record) return;
      await refreshRecords(client);
      toasts.add({ title: t("common.saved") });
      onDone(record);
    },
  });

  const problems = problemsOf(save.error, ({ field }) =>
    isSame(edits[field] ?? saved[field], save.variables?.[field]),
  );
  const editing: Editing = {
    collection: collection.name,
    area: "records",
    language: languages[0],
    titles,
    problems: byPath(problems),
    tries,
    readOnly: false,
  };

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (save.isPending || clash) return;
    if (base && !Object.keys(mine).length) {
      onDone(base);
      return;
    }
    if (needsOwner && !owner) {
      flushSync(() => setTries((now) => now + 1));
      focusProblem(form.current);
      return;
    }
    const added = { ...unsaved(start, {}), ...mine, ...(owner && { accountId: owner.id }) };
    save.mutate(base ? mine : added, {
      onError: () => {
        flushSync(() => setTries((now) => now + 1));
        focusProblem(form.current);
      },
    });
  }

  function choose(key: string, whose: "mine" | "theirs") {
    if (!clash) return;
    if (whose === "theirs") {
      const { [key]: _, ...rest } = edits;
      setEdits(rest);
    }
    const keys = clash.keys.filter((one) => one !== key);
    setClash(keys.length ? { ...clash, keys } : undefined);
  }

  return (
    <form ref={form} noValidate onSubmit={submit} className="grid grid-cols-1 gap-6">
      {save.error && problemsOf(save.error).length === 0 && <Alert>{explain(save.error)}</Alert>}
      {clash && (
        <Clashes
          by={null}
          clashes={clash.keys.flatMap((key) => {
            const field = collection.fields[key];
            return field ? [{ key, field, label: nameOf(key, field) }] : [];
          })}
          mine={edits}
          theirs={clash.theirs.values}
          titles={titles}
          onChoose={choose}
        />
      )}
      {needsOwner && (
        <ChoosePerson
          chosen={owner}
          onChoose={setOwner}
          error={tries && !owner ? t("fields.required") : undefined}
        />
      )}
      <EditingProvider value={editing}>
        <FieldList
          fields={collection.fields}
          values={{ ...saved, ...edits }}
          onChange={(name, change) => {
            const before = latest.current[name];
            setEdits((now) => ({
              ...now,
              [name]: applyChange(change, name in now ? now[name] : before),
            }));
          }}
        />
      </EditingProvider>
      <div className="bg-paper border-line sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-10 flex gap-2 border-t py-3 lg:bottom-0">
        <Button
          type="submit"
          variant="primary"
          pending={save.isPending}
          disabled={clash !== undefined}
        >
          {t("common.save")}
        </Button>
        <Button variant="quiet" onClick={() => onDone()}>
          {t("common.cancel")}
        </Button>
      </div>
      <LeaveGuard
        isUnsaved={() => Object.keys(mine).length > 0 && !save.isSuccess}
        warns={Object.keys(mine).length > 0}
      />
    </form>
  );
}
