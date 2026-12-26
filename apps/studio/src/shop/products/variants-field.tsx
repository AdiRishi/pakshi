import { type FieldDefinition, type Fields } from "@repo/definition";
import { type Json } from "@repo/definition/wire";
import { Section } from "@repo/ui";
import clsx from "clsx";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../../components/button.tsx";
import { Segments } from "../../components/choices.tsx";
import { goDownTheColumn } from "../../components/down-the-column.ts";
import { controlClass } from "../../components/field.tsx";
import { toasts } from "../../components/toasts.tsx";
import { applyChange, type Change } from "../../fields/change.ts";
import { FieldList, useFrame, type EditProps } from "../../fields/edit.tsx";
import { useEditing } from "../../fields/editing.ts";
import { Group } from "../../fields/group.tsx";
import { readAmount, readImage, readItems, readText, type Item } from "../../fields/values.ts";
import { useWords } from "../../i18n/words.ts";
import { AmountInput } from "../../money/amount-input.tsx";
import { words } from "../words.ts";
import { ChoicesEditor } from "./choices-editor.tsx";
import {
  addMissing,
  choicesOf,
  hasLost,
  losesPrice,
  missingIn,
  nameOfVariant,
  restore,
  restorePrices,
  withoutNewPrices,
} from "./variants.ts";

const columns = ["price", "was", "sku"] as const;
type ColumnName = (typeof columns)[number];

type How = (variants: readonly Item[]) => readonly Item[];

interface VariantsFieldProps extends EditProps<"list"> {
  variants: readonly Item[];
  /** Gets how to make the variants from those that are there by then. */
  change: (how: How) => void;
  /** The pictures of the product, to choose from. */
  pictures: Json | undefined;
}

/** What a product comes in and what each kind costs, in one table. */
export function VariantsField({
  pictures,
  variants,
  change: changeAll,
  ...props
}: VariantsFieldProps) {
  const { t } = useTranslation();
  const frame = useFrame(props);
  const { field } = props;
  const canPrice = !isLocked(field.fields.price);
  const change = canPrice
    ? changeAll
    : (how: How) => changeAll((now) => withoutNewPrices(now, how(now)));
  /** Whoever takes a variant away takes its price away too. */
  const canTakeOut = (how: How) => canPrice || !losesPrice(variants, how(variants));

  const offerUndo = (title: string, how: How) =>
    toasts.add({
      title,
      actionProps: { children: t("common.undo"), onClick: () => change(how) },
    });
  /** For something that takes variants with their prices away. */
  function changeWithUndo(title: string, how: How) {
    change(how);
    offerUndo(title, (now) => restore(now, variants));
  }

  const table = { ...props, variants, change, changeWithUndo, offerUndo, canPrice, canTakeOut };
  const [only, ...others] = variants;
  const { options: _, image: __, ...inOneKind } = field.fields;
  return (
    <Group {...frame} help={undefined}>
      <div className="grid gap-5">
        <ChoicesEditor
          choices={choicesOf(variants)}
          variants={variants}
          pictures={readItems(pictures).flatMap(({ image }) => readImage(image) ?? [])}
          onChange={change}
          onChangeWithUndo={changeWithUndo}
          canTakeOut={canTakeOut}
        />
        {only && others.length === 0 ? (
          <FieldList
            fields={inOneKind}
            values={only}
            prefix={`${props.path}.1.`}
            onChange={(name, next) =>
              change((now) => now.map((one) => ({ ...one, [name]: applyChange(next, one[name]) })))
            }
          />
        ) : (
          <>
            <VariantTable {...table} />
            <ForAll
              fields={field.fields}
              variants={variants}
              onChange={(name, next) =>
                change((now) => now.map((one) => ({ ...one, [name]: applyChange(next, null) })))
              }
            />
          </>
        )}
      </div>
    </Group>
  );
}

const sharedByMost = ["grams", "hsCode", "taxClass"] as const;

/** What the sizes and colours of a product nearly always have in common. */
function ForAll({
  fields,
  variants,
  onChange,
}: {
  fields: Fields;
  variants: readonly Item[];
  onChange: (name: string, next: Change) => void;
}) {
  const text = useWords(words);
  const [first] = variants;
  const isSame = (name: string) =>
    variants.every((one) => (one[name] ?? null) === (first?.[name] ?? null));
  const shown = sharedByMost.flatMap((name) => {
    const field = fields[name];
    if (!field) return [];
    return [[name, isSame(name) ? field : { ...field, help: text.differs }] as const];
  });
  if (!shown.length) return null;
  return (
    <Section title={text.taxAndDelivery} description={text.sameForAll}>
      <FieldList
        fields={Object.fromEntries(shown)}
        values={Object.fromEntries(
          shown.map(([name]) => [name, isSame(name) ? (first?.[name] ?? null) : null]),
        )}
        onChange={onChange}
      />
    </Section>
  );
}

interface VariantTableProps extends Omit<VariantsFieldProps, "pictures"> {
  changeWithUndo: (title: string, how: How) => void;
  offerUndo: (title: string, how: How) => void;
  canPrice: boolean;
  canTakeOut: (how: How) => boolean;
}

const isLocked = (field: FieldDefinition | undefined) =>
  field !== undefined && "staff" in field && field.staff === "read";
const currencyOf = (field: FieldDefinition | undefined) =>
  field?.kind === "money" ? field.currency : "";
const rowClasses = {
  withPrices:
    "grid grid-cols-[minmax(0,1fr)_7.5rem_2.75rem] items-center gap-x-3 @2xl:grid-cols-[minmax(0,1fr)_7.5rem_7.5rem_9rem_2.75rem]",
  withoutPrices: "grid grid-cols-[minmax(0,1fr)_9rem_2.75rem] items-center gap-x-3",
};

function VariantTable({
  field,
  path,
  variants,
  change,
  changeWithUndo,
  offerUndo,
  canPrice,
  canTakeOut,
}: VariantTableProps) {
  const { t } = useTranslation();
  const { problems } = useEditing();
  // A phone has room for one column beside the names.
  const seesPrices = canPrice || variants.some(({ price }) => readAmount(price));
  const prices = seesPrices ? (["price", "was"] as const) : [];
  const [shown, setShown] = useState<ColumnName>(seesPrices ? "price" : "sku");
  const rowClass = rowClasses[seesPrices ? "withPrices" : "withoutPrices"];
  /** What there was before somebody began to write one price for all. */
  const [before, setBefore] = useState(variants);
  const currency = currencyOf(field.fields.price);
  const missing = missingIn(variants);
  const cellClass = (column: ColumnName) => clsx(column !== shown && "hidden @2xl:block");

  const set = (name: ColumnName, next: Change, id?: string) =>
    change((now) =>
      now.map((one) =>
        id === undefined || one.id === id ? { ...one, [name]: applyChange(next, one[name]) } : one,
      ),
    );
  const same = (name: "price" | "was") => {
    const [one, ...others] = variants.map((variant) => JSON.stringify(variant[name] ?? null));
    return others.every((other) => other === one) ? variants[0]?.[name] : null;
  };

  return (
    <div className="@container">
      {seesPrices && (
        <div className="mb-2 @2xl:hidden">
          <Segments
            label={t("product.columns")}
            value={shown}
            onChange={setShown}
            options={columns.map((value) => ({ value, label: t(`product.${value}`) }))}
          />
        </div>
      )}
      <div className="border-line border-y">
        <div
          aria-hidden
          className={`${rowClass} text-muted-foreground hidden py-1.5 text-sm @2xl:grid`}
        >
          <span />
          {[...prices, "sku" as const].map((column) => (
            <span key={column}>{t(`product.${column}`)}</span>
          ))}
        </div>
        {canPrice && (
          <div className={`${rowClass} bg-wash border-line border-b py-2 pl-3 @2xl:border-t`}>
            <span className="font-medium">{t("product.all")}</span>
            {prices.map((column) => (
              <span
                key={column}
                className={cellClass(column)}
                onFocus={() => setBefore(variants)}
                onBlur={() => {
                  if (hasLost(before, variants, column))
                    offerUndo(t("product.sameForAll"), (now) => restorePrices(now, before, column));
                }}
              >
                <AmountInput
                  label={`${t("product.all")}, ${t(`product.${column}`)}`}
                  column={column}
                  currency={currency}
                  value={readAmount(same(column))}
                  onChange={(next) => set(column, next ?? null)}
                />
              </span>
            ))}
          </div>
        )}
        <ul className="divide-line divide-y">
          {variants.map((variant, index) => {
            const name = nameOfVariant(variant);
            const problem = problems.get(`${path}.${index + 1}.price`)?.message;
            const image = readImage(variant.image);
            const takeOut: How = (now) => now.filter(({ id }) => id !== variant.id);
            return (
              <li key={variant.id} className="py-1.5 pl-3">
                <div className={rowClass}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    {image && (
                      <img
                        src={image.url}
                        alt=""
                        className="size-8 shrink-0 rounded object-cover"
                      />
                    )}
                    <span className="min-w-0 wrap-anywhere">{name || t("fields.newItem")}</span>
                  </span>
                  {prices.map((column) => (
                    <span key={column} className={cellClass(column)}>
                      <AmountInput
                        label={`${name}, ${t(`product.${column}`)}`}
                        column={column}
                        currency={currency}
                        value={readAmount(variant[column])}
                        readOnly={!canPrice}
                        error={column === "price" ? problem : undefined}
                        onChange={(next) => set(column, next ?? null, variant.id)}
                      />
                    </span>
                  ))}
                  <span className={cellClass("sku")}>
                    <input
                      aria-label={`${name}, ${t("product.sku")}`}
                      data-column="sku"
                      autoComplete="off"
                      spellCheck={false}
                      value={readText(variant.sku) ?? ""}
                      onKeyDown={goDownTheColumn}
                      onChange={({ target }) => set("sku", target.value || null, variant.id)}
                      className={controlClass}
                    />
                  </span>
                  {canTakeOut(takeOut) && (
                    <IconButton
                      label={t("product.dontOffer", { name })}
                      onClick={() => changeWithUndo(t("fields.removed", { item: name }), takeOut)}
                    >
                      <X aria-hidden />
                    </IconButton>
                  )}
                </div>
                {problem && (
                  <p className="text-danger mt-1 text-sm">
                    {canPrice ? problem : t("product.needsPrice")}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {missing.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">{t("product.notOffered")}</span>
          {missing.map((options) => {
            const name = options.map(({ value }) => value).join(", ");
            return (
              <Button
                key={name}
                icon={<Plus aria-hidden />}
                aria-label={t("product.offer", { name })}
                onClick={() => change((now) => addMissing(now, options))}
              >
                {name}
              </Button>
            );
          })}
        </div>
      )}
    </div>
  );
}
