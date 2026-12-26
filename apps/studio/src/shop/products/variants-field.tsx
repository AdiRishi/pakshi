import { type FieldDefinition, type Fields } from "@repo/definition";
import { type Json } from "@repo/definition/wire";
import { Section } from "@repo/ui";
import clsx from "clsx";
import { Ellipsis, Infinity as Endless, Plus, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../../components/button.tsx";
import { Segments } from "../../components/choices.tsx";
import { goDownTheColumn } from "../../components/down-the-column.ts";
import { controlClass } from "../../components/field.tsx";
import { Menu, MenuItem } from "../../components/menu.tsx";
import { toasts } from "../../components/toasts.tsx";
import { applyChange, type Change } from "../../fields/change.ts";
import { FieldList, useFrame, type EditProps } from "../../fields/edit.tsx";
import { useEditing } from "../../fields/editing.ts";
import { Group } from "../../fields/group.tsx";
import { readAmount, readImage, readItems, readText, type Item } from "../../fields/values.ts";
import { useWords } from "../../i18n/words.ts";
import { AmountInput } from "../../money/amount-input.tsx";
import { CountRow } from "../stock/count-row.tsx";
import { CountInput, CountMenu, useCount } from "../stock/count.tsx";
import { words } from "../words.ts";
import { ChoicesEditor } from "./choices-editor.tsx";
import { useNumbers, type Numbers } from "./numbers.tsx";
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

const columns = ["price", "was", "stock", "sku", "barcode"] as const;
const written = ["sku", "barcode"] as const;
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
          <OneKind
            fields={field.fields}
            only={only}
            path={props.path}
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

interface OneKindProps {
  fields: Fields;
  only: Item;
  path: string;
  onChange: (name: string, next: Change) => void;
}

const only = (fields: Fields, names: readonly string[]): Fields =>
  Object.fromEntries(Object.entries(fields).filter(([name]) => names.includes(name)));

/** A product that comes in one kind: its price, how many there are, and what else there is to say. */
function OneKind({ fields, only: variant, path, onChange }: OneKindProps) {
  const { t } = useTranslation();
  const text = useWords(words);
  const numbers = useNumbers();
  const list = (names: readonly string[]) => (
    <FieldList
      fields={only(fields, names)}
      values={variant}
      prefix={`${path}.1.`}
      onChange={onChange}
    />
  );
  return (
    <>
      {list(["price", "was"])}
      {numbers && (
        <div className="grid gap-1.5">
          <ul className="border-line border-y">
            <CountRow
              name={t("stock.howMany")}
              stock={numbers.stockOf(variant.id)}
              counting={numbers.counting}
            />
          </ul>
          <p className="text-muted-foreground text-sm text-pretty">{numbers.why}</p>
        </div>
      )}
      {list(written)}
      <Section title={text.taxAndDelivery}>{list(sharedByMost)}</Section>
    </>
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

interface StockProps {
  numbers: Numbers;
  variant: string;
}

function StockCell({
  name,
  numbers: { counting, stockOf },
  variant,
}: StockProps & { name: string }) {
  const { t } = useTranslation();
  const columnNames = useWords(words).columns;
  const stock = stockOf(variant);
  const { text, problem, notes } = useCount({ stock, counting });
  if (text === null)
    return (
      <span className="text-muted-foreground flex h-11 items-center justify-end text-sm lg:h-9">
        <Endless aria-label={t("stock.endless")} className="size-4.5" />
      </span>
    );
  return (
    <span className="flex justify-end">
      <CountInput
        {...{ text, stock, counting }}
        label={`${name}, ${columnNames.stock}`}
        isInvalid={problem !== undefined}
        describedBy={problem || notes.length ? `${variant}-stock` : undefined}
      />
    </span>
  );
}

function StockNote({ numbers: { counting, stockOf }, variant }: StockProps) {
  const { problem, notes } = useCount({ stock: stockOf(variant), counting });
  if (problem === undefined && !notes.length) return null;
  return (
    <p id={`${variant}-stock`} className="text-muted-foreground mt-1 text-sm text-pretty">
      {problem && <span className="text-danger block">{problem}</span>}
      {notes.join(" ")}
    </p>
  );
}

interface RowMenuProps {
  name: string;
  variant: string;
  numbers: Numbers | undefined;
  /** `undefined` for whoever may not take its price away. */
  onTakeOut: (() => void) | undefined;
}

function RowMenu({ name, variant, numbers, onTakeOut }: RowMenuProps) {
  const { t } = useTranslation();
  const label = t("product.dontOffer", { name });
  if (!numbers)
    return (
      onTakeOut && (
        <IconButton label={label} onClick={onTakeOut}>
          <X aria-hidden />
        </IconButton>
      )
    );
  const { counting, stockOf } = numbers;
  const stock = stockOf(variant);
  const typed = counting.counts.get(variant);
  const isEndless = (typed ? typed.text : stock.onShelf) === null;
  return (
    <CountMenu {...{ name, stock, counting, isEndless }}>
      {onTakeOut && (
        <MenuItem onClick={onTakeOut}>
          <X aria-hidden />
          {label}
        </MenuItem>
      )}
    </CountMenu>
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
    "grid grid-cols-[minmax(0,1fr)_7.5rem_2.75rem] items-center gap-x-3 @2xl:grid-cols-[minmax(0,1fr)_7rem_7rem_4.5rem_6rem_7rem_2.75rem]",
  withoutPrices:
    "grid grid-cols-[minmax(0,1fr)_7.5rem_2.75rem] items-center gap-x-3 @2xl:grid-cols-[minmax(0,1fr)_4.5rem_8rem_8rem_2.75rem]",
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
  const numbers = useNumbers();
  const text = useWords(words);
  const inTable = columns.filter((column) => {
    if (column === "price" || column === "was") return seesPrices;
    return column !== "stock" || numbers !== undefined;
  });
  const [chosen, setShown] = useState<ColumnName>("price");
  const shown = inTable.includes(chosen) ? chosen : inTable[0];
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
      {shown && (
        <div className="mb-2 @2xl:hidden">
          <Segments
            label={t("product.columns")}
            value={shown}
            onChange={setShown}
            options={inTable.map((value) => ({ value, label: text.columns[value] }))}
          />
        </div>
      )}
      <div className="border-line border-y">
        <div
          aria-hidden
          className={`${rowClass} text-muted-foreground hidden py-1.5 text-sm @2xl:grid`}
        >
          <span />
          {inTable.map((column) => (
            <span key={column} className={clsx(column === "stock" && "text-right")}>
              {text.columns[column]}
            </span>
          ))}
        </div>
        {(canPrice || numbers) && (
          <div className={`${rowClass} bg-wash border-line border-b py-2 pl-3 @2xl:border-t`}>
            <span className="font-medium">{t("product.all")}</span>
            {canPrice
              ? prices.map((column) => (
                  <span
                    key={column}
                    className={cellClass(column)}
                    onFocus={() => setBefore(variants)}
                    onBlur={() => {
                      if (hasLost(before, variants, column))
                        offerUndo(t("product.sameForAll"), (now) =>
                          restorePrices(now, before, column),
                        );
                    }}
                  >
                    <AmountInput
                      label={`${t("product.all")}, ${text.columns[column]}`}
                      column={column}
                      currency={currency}
                      value={readAmount(same(column))}
                      onChange={(next) => set(column, next ?? null)}
                    />
                  </span>
                ))
              : prices.map((column) => <span key={column} className={cellClass(column)} />)}
            {numbers && (
              <>
                <span className={cellClass("stock")} />
                {written.map((column) => (
                  <span key={column} className={cellClass(column)} />
                ))}
                <Menu
                  align="end"
                  trigger={
                    <IconButton label={t("stock.more", { name: t("product.all") })}>
                      <Ellipsis aria-hidden />
                    </IconButton>
                  }
                >
                  <MenuItem
                    onClick={() => {
                      for (const { id } of variants)
                        numbers.counting.type(numbers.stockOf(id), null);
                    }}
                  >
                    <Endless aria-hidden />
                    {t("stock.allEndless")}
                  </MenuItem>
                </Menu>
              </>
            )}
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
                        label={`${name}, ${text.columns[column]}`}
                        column={column}
                        currency={currency}
                        value={readAmount(variant[column])}
                        readOnly={!canPrice}
                        error={column === "price" ? problem : undefined}
                        onChange={(next) => set(column, next ?? null, variant.id)}
                      />
                    </span>
                  ))}
                  {numbers && (
                    <span className={cellClass("stock")}>
                      <StockCell name={name} numbers={numbers} variant={variant.id} />
                    </span>
                  )}
                  {written.map((column) => (
                    <span key={column} className={cellClass(column)}>
                      <input
                        aria-label={`${name}, ${text.columns[column]}`}
                        data-column={column}
                        autoComplete="off"
                        spellCheck={false}
                        value={readText(variant[column]) ?? ""}
                        onKeyDown={goDownTheColumn}
                        onChange={({ target }) => set(column, target.value || null, variant.id)}
                        className={controlClass}
                      />
                    </span>
                  ))}
                  <RowMenu
                    name={name}
                    variant={variant.id}
                    numbers={numbers}
                    onTakeOut={
                      canTakeOut(takeOut)
                        ? () => changeWithUndo(t("fields.removed", { item: name }), takeOut)
                        : undefined
                    }
                  />
                </div>
                {numbers && <StockNote numbers={numbers} variant={variant.id} />}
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
      {numbers && <p className="text-muted-foreground mt-2 text-sm text-pretty">{numbers.why}</p>}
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
