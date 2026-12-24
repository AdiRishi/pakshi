import type { Discount, CommerceOverview as Overview } from "@pakshi/staff";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { momentAt, useClock, type Clock } from "../clock.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { Field, TextField } from "../components/field.tsx";
import { FormDialog } from "../components/form-dialog.tsx";
import { Segments } from "../components/segments.tsx";
import { useTimeZoneNote } from "../components/time-zone-note.tsx";
import { UnitField } from "../components/unit-field.tsx";
import { toLocalInput } from "../format.ts";
import { decimalInput, moneyInput, parseDecimal, parseMoney } from "../money.ts";
import { maxName, regionName, regionsOf, sameRegion, type Region } from "./catalogue.ts";
import { useEdits, useSave, type Input } from "./data.ts";
import { RegionSelect } from "./region-select.tsx";

interface DiscountDialogProps {
  overview: Overview;
  /** The region of an existing code, or the first choice for a new one. */
  region: Region;
  discount: Discount | undefined;
  onClose: () => void;
}

const localInput = (time: number | undefined, clock: Clock) =>
  time === undefined ? "" : toLocalInput(new Date(time).toISOString(), clock);

function timeOf(text: string, { timeZone }: Clock) {
  const time = momentAt(text, timeZone);
  return Number.isNaN(time) ? undefined : time;
}

export function DiscountDialog({ overview, region, discount, onClose }: DiscountDialogProps) {
  const { t } = useTranslation();
  const clock = useClock();
  const note = useTimeZoneNote();
  const [chosen, setChosen] = useState(region);
  const { market, currency } = chosen;
  const save = useSave({
    operation: "saveDiscount",
    send: (input: Input<"saveDiscount">, idempotencyKey) =>
      api.commerce("saveDiscount", { ...input, idempotencyKey }),
    done: t("store.discount.saved"),
    onSaved: onClose,
  });
  const benefit = discount?.benefit;
  const { fields, revision, edit, checked, check } = useEdits(
    {
      fields: {
        code: discount?.code ?? "",
        label: discount?.label ?? "",
        kind: benefit?.kind ?? "percent",
        percent: benefit?.kind === "percent" ? decimalInput(benefit.basisPoints, 2) : "",
        amount: benefit?.kind === "fixed" ? moneyInput(benefit.amount, currency) : "",
        minimum: discount?.minimumSubtotal ? moneyInput(discount.minimumSubtotal, currency) : "",
        starts: localInput(discount?.startsAt, clock),
        ends: localInput(discount?.endsAt, clock),
        active: discount?.active ?? true,
      },
      revision: discount?.revision ?? null,
    },
    save.conflicted,
  );
  const { kind, active } = fields;
  const code = fields.code.trim();
  const label = fields.label.trim();
  const taken =
    !discount &&
    overview.discounts.some((other) => other.code === code && sameRegion(other, chosen));
  const basisPoints = parseDecimal(fields.percent, 2);
  const validPercent = basisPoints !== undefined && basisPoints > 0 && basisPoints <= 10_000;
  const amount = parseMoney(fields.amount, currency);
  const minimumSubtotal = fields.minimum.trim() ? parseMoney(fields.minimum, currency) : 0;
  const startsAt = timeOf(fields.starts, clock);
  const endsAt = timeOf(fields.ends, clock);
  const backwards = startsAt !== undefined && endsAt !== undefined && endsAt <= startsAt;

  function terms(): Discount["benefit"] | undefined {
    if (kind === "percent") return validPercent ? { kind, basisPoints } : undefined;
    return amount ? { kind, amount } : undefined;
  }

  function submit() {
    check();
    const next = terms();
    if (!code || taken || !label || !next || minimumSubtotal === undefined || backwards) return;
    save.mutate({
      code,
      market,
      currency,
      label,
      active,
      minimumSubtotal,
      benefit: next,
      ...(startsAt !== undefined && { startsAt }),
      ...(endsAt !== undefined && { endsAt }),
      revision,
    });
  }

  function codeProblem() {
    if (!checked) return undefined;
    if (!code) return t("store.discount.codeRequired");
    return taken ? t("store.discount.taken") : undefined;
  }

  return (
    <FormDialog
      title={discount ? t("store.discount.edit", { code: discount.code }) : t("store.discount.add")}
      description={discount && regionName(discount)}
      action={t(discount ? "store.save" : "store.discount.create")}
      pending={save.isPending}
      problem={save.problem}
      onClose={onClose}
      onSubmit={submit}
    >
      {!discount && (
        <>
          <TextField
            label={t("store.discount.code")}
            help={t("store.discount.codeHelp")}
            value={fields.code}
            maxLength={maxName}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            onChange={({ target }) => edit({ code: target.value })}
            error={codeProblem()}
          />
          <Field label={t("store.region.one")}>
            {(control) => (
              <RegionSelect
                {...control}
                regions={regionsOf(overview)}
                value={chosen}
                onChange={setChosen}
              />
            )}
          </Field>
        </>
      )}
      <TextField
        label={t("store.discount.label")}
        help={t("store.discount.labelHelp")}
        value={fields.label}
        maxLength={maxName}
        autoComplete="off"
        onChange={({ target }) => edit({ label: target.value })}
        error={checked && !label ? t("store.discount.labelRequired") : undefined}
      />
      <Segments
        label={t("store.discount.kind")}
        value={kind}
        onChange={(next) => edit({ kind: next })}
        options={[
          { value: "percent", label: t("store.discount.percent") },
          { value: "fixed", label: t("store.discount.fixed") },
        ]}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        {kind === "percent" ? (
          <UnitField
            key="percent"
            label={t("store.discount.percentOff")}
            unit="%"
            value={fields.percent}
            onChange={({ target }) => edit({ percent: target.value })}
            error={checked && !validPercent ? t("store.discount.percentRequired") : undefined}
          />
        ) : (
          <UnitField
            key="fixed"
            label={t("store.discount.amountOff")}
            unit={currency}
            value={fields.amount}
            onChange={({ target }) => edit({ amount: target.value })}
            error={checked && !amount ? t("store.discount.amountRequired") : undefined}
          />
        )}
        <UnitField
          label={t("store.discount.minimum")}
          tag={t("common.optional")}
          unit={currency}
          value={fields.minimum}
          onChange={({ target }) => edit({ minimum: target.value })}
          error={checked && minimumSubtotal === undefined ? t("store.amountRequired") : undefined}
        />
        <TextField
          label={t("store.discount.startsAt")}
          type="datetime-local"
          value={fields.starts}
          onChange={({ target }) => edit({ starts: target.value })}
        />
        <TextField
          label={t("store.discount.endsAt")}
          type="datetime-local"
          value={fields.ends}
          onChange={({ target }) => edit({ ends: target.value })}
          error={checked && backwards ? t("store.discount.backwards") : undefined}
        />
      </div>
      <p className="text-muted -mt-2 text-pretty">
        {t("store.discount.timesHelp")} {note([startsAt, endsAt])}
      </p>
      <Checkbox
        label={t("store.discount.active")}
        checked={active}
        onChange={(next) => edit({ active: next })}
      />
    </FormDialog>
  );
}
