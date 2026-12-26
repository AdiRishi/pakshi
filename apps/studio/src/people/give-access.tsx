import { dayOf } from "@repo/definition/values";
import { wireDate } from "@repo/definition/wire";
import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ask } from "../api.ts";
import { Choices } from "../components/choices.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { controlClass, Field } from "../components/field.tsx";
import { useSettled } from "../components/picker.tsx";
import { Select } from "../components/select.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { fromLocalInput } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useClock, useSite } from "../shell/site.ts";
import { ChooseOne, type Chosen } from "./choose-one.tsx";
import { everything } from "./data.ts";

interface GiveAccessProps {
  accountId: string;
  name: string;
  onDone: () => Promise<void>;
  onClose: () => void;
}

/** Opens something for a person as a present: one thing or a whole part of the site. */
export function GiveAccess({ accountId, name, onDone, onClose }: GiveAccessProps) {
  const { t } = useTranslation();
  const explain = useExplain();
  const clock = useClock();
  const now = useNow();
  const parts = (useSite().accounts?.opens ?? []).filter(({ canGive }) => canGive);
  const [collection, setCollection] = useState(parts[0]?.collection ?? "");
  const [scope, setScope] = useState<"one" | "all">("one");
  const [entry, setEntry] = useState<Chosen>();
  const [day, setDay] = useState("");
  const [tried, setTried] = useState(false);
  const [search, setSearch] = useState("");
  const entries = useQuery({
    ...ask("entries.find", { collection, search: useSettled(search.trim()) || null }),
    placeholderData: keepPreviousData,
    enabled: scope === "one",
  });
  const label = parts.find((one) => one.collection === collection)?.label ?? "";
  const opens = scope === "all" ? everything : entry?.id;
  const until = day ? fromLocalInput(`${day}T23:59`, clock) : undefined;

  const give = useMutation({
    mutationFn: (what: string) =>
      api.call("access.give", {
        accountId,
        opens: { [collection]: what },
        until: until === undefined ? null : wireDate(new Date(until)),
      }),
    onSuccess: async () => {
      await onDone();
      toasts.add({ title: t("access.given", { name }) });
      onClose();
    },
  });

  return (
    <FormDialog
      title={t("access.giveTitle", { name })}
      description={t("access.giveHelp")}
      action={t("access.give")}
      pending={give.isPending}
      problem={give.error ? explain(give.error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (opens !== undefined) give.mutate(opens);
      }}
    >
      {parts.length > 1 && (
        <Field label={t("access.part")}>
          {(control) => (
            <Select
              {...control}
              value={collection}
              onChange={({ target }) => {
                setCollection(target.value);
                setEntry(undefined);
              }}
            >
              {parts.map((one) => (
                <option key={one.collection} value={one.collection}>
                  {one.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      <Choices
        label={t("access.what")}
        value={scope}
        onChange={setScope}
        options={[
          { value: "one", label: t("access.one") },
          {
            value: "all",
            label: t("access.everythingIn", { label }),
            help: t("access.everythingHelp"),
          },
        ]}
      />
      {scope === "one" && (
        <ChooseOne
          key={collection}
          label={label}
          chosen={entry}
          onChoose={setEntry}
          options={entries}
          search={search}
          onSearch={setSearch}
          error={tried && !entry ? t("access.choose") : undefined}
        />
      )}
      <Field label={t("access.lastDay")} tag={t("fields.optional")} help={t("access.lastDayHelp")}>
        {(control) => (
          <input
            {...control}
            type="date"
            min={dayOf(now, clock.timeZone)}
            value={day}
            onChange={({ target }) => setDay(target.value)}
            className={`${controlClass} max-w-56`}
          />
        )}
      </Field>
    </FormDialog>
  );
}
