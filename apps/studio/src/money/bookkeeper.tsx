import { useMutation } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Segments } from "../components/choices.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { download } from "../components/download.ts";
import { Field } from "../components/field.tsx";
import { Select } from "../components/select.tsx";
import { useExplain } from "../errors.ts";
import { useClock } from "../shell/site.ts";
import { periodsOf } from "./periods.ts";

/** Gives all payments of a month or a quarter as a file. */
export function Bookkeeper() {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button icon={<Download aria-hidden />} onClick={() => setIsOpen(true)}>
        {t("bookkeeper.action")}
      </Button>
      {isOpen && <ChoosePeriod onClose={() => setIsOpen(false)} />}
    </>
  );
}

const lengths = { month: 1, quarter: 3 };

function ChoosePeriod({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const clock = useClock();
  const explain = useExplain();
  const [each, setEach] = useState<keyof typeof lengths>("month");
  // Mostly somebody wants the last one that is over.
  const [chosen, setChosen] = useState(1);
  const periods = periodsOf(lengths[each], clock);
  const make = useMutation({
    mutationFn: ({ from, until }: { from: number; until: number }) =>
      api.call("money.export", { from, until }),
    onSuccess: (file) => {
      download(file);
      onClose();
    },
  });
  return (
    <FormDialog
      title={t("bookkeeper.title")}
      description={t("bookkeeper.help")}
      action={t("bookkeeper.download")}
      pending={make.isPending}
      problem={make.error ? explain(make.error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        const period = periods[chosen];
        if (period) make.mutate(period);
      }}
    >
      <Segments
        label={t("bookkeeper.each")}
        value={each}
        onChange={(next) => {
          setEach(next);
          setChosen(1);
        }}
        options={[
          { value: "month", label: t("bookkeeper.month") },
          { value: "quarter", label: t("bookkeeper.quarter") },
        ]}
      />
      <Field label={t("bookkeeper.which")}>
        {(control) => (
          <Select
            {...control}
            value={chosen}
            onChange={({ target }) => setChosen(Number(target.value))}
          >
            {periods.map(({ from, name }, index) => (
              <option key={from} value={index}>
                {name}
              </option>
            ))}
          </Select>
        )}
      </Field>
    </FormDialog>
  );
}
