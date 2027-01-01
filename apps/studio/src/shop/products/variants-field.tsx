import type { Fields } from "@repo/definition";
import { type Json } from "@repo/definition/wire";
import { Section, SelectField, toast } from "@repo/ui";
import clsx from "clsx";
import { Ellipsis, Infinity as Endless, X } from "lucide-react";
import { useId, useState } from "react";

import { IconButton } from "../../components/button.tsx";
import { Segments } from "../../components/choices.tsx";
import { goDownTheColumn } from "../../components/down-the-column.ts";
import { controlClass } from "../../components/field.tsx";
import { Menu, MenuItem } from "../../components/menu.tsx";
import { toasts } from "../../components/toasts.tsx";
import { applyChange, type Change } from "../../fields/change.ts";
import { FieldList, useFrame, type EditProps } from "../../fields/edit.tsx";
import { useEditing } from "../../fields/editing.ts";
import { Group } from "../../fields/group.tsx";
import { readImage, readItems, readText, type Item } from "../../fields/values.ts";
import { words as fieldWords } from "../../fields/words.ts";
import { useWords } from "../../i18n/words.ts";
import { AmountInput, type Amount } from "../../money/amount-input.tsx";
import { useMarketName, usualMarket } from "../markets.ts";
import { CountRow } from "../stock/count-row.tsx";
import { words as countWords } from "../stock/count-words.ts";
import { CountInput, CountMenu, useCount } from "../stock/count.tsx";
import { words } from "../words.ts";
import { words as availabilityWords } from "./availability-words.ts";
import { ChoicesEditor } from "./choices-editor.tsx";
import { useNumbers, type Numbers } from "./numbers.tsx";
import { OfferVariant } from "./offer-variant.tsx";
import { TaxKindField } from "./tax-kind-field.tsx";
import { words as variantWords } from "./variant-words.ts";
import {
  addMissing,
  addedTo,
  nameOfVariant,
  restore,
  sameOptions,
  variantGrid,
} from "./variants.ts";

const columns = ["price", "stock", "sku", "barcode"] as const;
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
  const fieldText = useWords(fieldWords);
  const frame = useFrame(props);
  const { field } = props;
  const { pricing, product, canPrice, seesPrices, stock, why } = useNumbers();
  const undoId = useId();
  const labels = useWords(variantWords);
  function change(how: How) {
    const next = how(variants);
    if (!sameOptions(variants, next)) toast.dismiss(undoId);
    const addedVariants = addedTo(variants, next);
    if (!addedVariants.length) return changeAll(how);
    changeAll(() => next);
    if (canPrice)
      for (const [added, like] of addedVariants)
        for (const name of ["price", "recommended"] as const)
          pricing.type(product, [added], name, pricing.value(like, name));
  }
  function changeWithUndo(title: string, how: How) {
    const after = how(variants);
    changeAll(how);
    const kept = new Set(after.map(({ id }) => id));
    const excluded = variants.filter(
      ({ id }) => !kept.has(id) && stock?.counting.changes.some(({ variant }) => variant === id),
    );
    toast.success(title, {
      id: undoId,
      ...(excluded.length > 0 && { description: labels.excluded(excluded.map(nameOfVariant)) }),
      action: {
        label: fieldText.undo,
        onAction: () => changeAll((now) => restore(now, variants, after)),
      },
    });
  }

  const grid = variantGrid(variants);
  const [only, ...others] = variants;
  return (
    <Group {...frame} help={undefined}>
      <div className="grid gap-5">
        <ChoicesEditor
          choices={grid.choices}
          variants={variants}
          pictures={readItems(pictures).flatMap(({ image }) => readImage(image) ?? [])}
          onChange={change}
          onChangeWithUndo={changeWithUndo}
        />
        {seesPrices && <PriceMarketChoice />}
        {(seesPrices || stock) && (
          <p className="text-muted-foreground text-sm text-pretty">{why}</p>
        )}
        {only && others.length === 0 ? (
          <OneKind
            fields={field.fields}
            only={only}
            onStart={() => {
              if (!readItems(props.value).length) changeAll((now) => now);
            }}
            path={props.path}
            onChange={(name, next) =>
              change((now) => now.map((one) => ({ ...one, [name]: applyChange(next, one[name]) })))
            }
          />
        ) : (
          <>
            <VariantTable
              path={props.path}
              variants={variants}
              change={change}
              changeWithUndo={changeWithUndo}
            />
            <OfferVariant
              grid={grid}
              onOffer={(options) => change((now) => addMissing(now, options))}
            />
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

/** Which buyers the prices below are for, in a shop with several markets. */
function PriceMarketChoice() {
  const text = useWords(availabilityWords);
  const marketName = useMarketName();
  const { market, pricing } = useNumbers();
  if (market.all.length < 2) return null;
  const isTyping = pricing.count > 0;
  const other = market.all.find(({ id }) => id === market.id && id !== usualMarket);
  const { problems } = useEditing();
  const isRefused = other && [...problems.keys()].some((path) => path.endsWith(".price"));
  return (
    <div className="max-w-sm">
      <SelectField
        label={text.market}
        choices={market.all.map((one) => ({
          value: one.id,
          label: text.marketName(marketName(one), one.currency),
        }))}
        value={market.id}
        onChange={(next) => next && market.choose(next)}
        isDisabled={isTyping}
        error={isRefused ? text.usualFirst : undefined}
        hint={isTyping ? text.saveFirst : other ? text.otherMarket(marketName(other)) : undefined}
      />
    </div>
  );
}

interface OneKindProps {
  fields: Fields;
  only: Item;
  onStart: () => void;
  path: string;
  onChange: (name: string, next: Change) => void;
}

const only = (fields: Fields, names: readonly string[]): Fields =>
  Object.fromEntries(Object.entries(fields).filter(([name]) => names.includes(name)));

/** A product that comes in one kind: its price, how many there are, and what else there is to say. */
function OneKind({ fields, only: variant, path, onChange, onStart }: OneKindProps) {
  const labels = useWords(variantWords);
  const countText = useWords(countWords);
  const text = useWords(words);
  const { pricing, product, canPrice, seesPrices, stock: numbers } = useNumbers();
  const { problems } = useEditing();
  const problem = problems.get(`${path}.1.price`)?.message;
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
      {seesPrices &&
        (["price", "recommended"] as const).map((name) => (
          <div key={name} data-price={name === "price" ? variant.id : undefined}>
            <AmountInput
              label={text.columns[name]}
              currency={pricing.currency}
              value={pricing.value(variant.id, name)}
              {...pricing.inputOf(variant.id, name)}
              readOnly={!canPrice}
              help={name === "recommended" ? text.recommendedHelp : undefined}
              error={name === "price" && !pricing.value(variant.id, name) ? problem : undefined}
              onChange={(amount, text) => {
                onStart();
                pricing.type(product, [variant.id], name, amount, text);
              }}
            />
          </div>
        ))}
      {!seesPrices && problem && <p className="text-danger text-sm">{labels.needsPrice}</p>}
      {numbers && (
        <div className="grid gap-1.5">
          <ul className="border-line border-y">
            <CountRow
              name={countText.howMany}
              stock={numbers.stockOf(variant.id)}
              counting={{
                ...numbers.counting,
                type: (stock, text) => {
                  onStart();
                  numbers.counting.type(stock, text);
                },
              }}
            />
          </ul>
        </div>
      )}
      {list(written)}
      <Section title={text.taxAndDelivery}>
        {list(sharedByMost)}
        {fields["taxClass"]?.kind === "text" && (
          <TaxKindField
            name="taxClass"
            field={fields["taxClass"]}
            path={`${path}.1.taxClass`}
            value={variant["taxClass"]}
            onChange={(next) => onChange("taxClass", next)}
          />
        )}
      </Section>
    </>
  );
}

const sharedByMost = ["grams", "hsCode"] as const;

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
  const { taxClass } = fields;
  if (!shown.length && !taxClass) return null;
  return (
    <Section title={text.taxAndDelivery} description={text.sameForAll}>
      <FieldList
        fields={Object.fromEntries(shown)}
        values={Object.fromEntries(
          shown.map(([name]) => [name, isSame(name) ? (first?.[name] ?? null) : null]),
        )}
        onChange={onChange}
      />
      {taxClass?.kind === "text" && (
        <TaxKindField
          name="taxClass"
          field={isSame("taxClass") ? taxClass : { ...taxClass, help: text.differs }}
          path="taxClass"
          value={isSame("taxClass") ? first?.["taxClass"] : null}
          onChange={(next) => onChange("taxClass", next)}
        />
      )}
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
  const countText = useWords(countWords);
  const columnNames = useWords(words).columns;
  const stock = stockOf(variant);
  const { text, problem, notes } = useCount({ stock, counting });
  if (text === null)
    return (
      <span className="text-muted-foreground flex h-11 items-center justify-end text-sm lg:h-9">
        <Endless aria-label={countText.endless} className="size-4.5" />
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

function RowMenu({
  name,
  variant,
  onTakeOut,
  onRecommend,
}: {
  name: string;
  variant: string;
  onTakeOut: () => void;
  onRecommend: () => void;
}) {
  const labels = useWords(variantWords);
  const countText = useWords(countWords);
  const { stock: numbers, canPrice } = useNumbers();
  const text = useWords(words);
  const items = (
    <>
      {canPrice && <MenuItem onClick={onRecommend}>{text.columns.recommended}</MenuItem>}
      <MenuItem onClick={onTakeOut}>
        <X aria-hidden />
        {labels.dontOffer(name)}
      </MenuItem>
    </>
  );
  if (!numbers)
    return (
      <Menu
        align="end"
        trigger={
          <IconButton label={countText.more(name)}>
            <Ellipsis aria-hidden />
          </IconButton>
        }
      >
        {items}
      </Menu>
    );
  const { counting, stockOf } = numbers;
  const stock = stockOf(variant);
  const typed = counting.counts.get(variant);
  const isEndless = (typed ? typed.text : stock.onShelf) === null;
  return <CountMenu {...{ name, stock, counting, isEndless }}>{items}</CountMenu>;
}

interface VariantTableProps extends Pick<VariantsFieldProps, "path" | "variants" | "change"> {
  changeWithUndo: (title: string, how: How) => void;
}

function VariantTable({ path, variants, change, changeWithUndo }: VariantTableProps) {
  const labels = useWords(variantWords);
  const countText = useWords(countWords);
  const { canPrice, seesPrices, stock: numbers, market } = useNumbers();
  const text = useWords(words);
  const inTable = columns.filter((column) => {
    if (column === "price") return seesPrices;
    return column !== "stock" || numbers !== undefined;
  });
  // Whoever asks for a missing price gets to it, also from another column on a phone.
  const [chosen, setChosen] = useState<{ column: ColumnName; after: typeof market.wanted }>();
  const column = chosen && chosen.after === market.wanted ? chosen.column : "price";
  const shown = inTable.includes(column) ? column : inTable[0];
  const rowClass = clsx(
    "grid grid-cols-[minmax(0,1fr)_7.5rem_2.75rem] items-center gap-x-3",
    seesPrices && numbers && "@2xl:grid-cols-[minmax(0,1fr)_8rem_4.5rem_7rem_8rem_2.75rem]",
    seesPrices && !numbers && "@2xl:grid-cols-[minmax(0,1fr)_8rem_7rem_8rem_2.75rem]",
    !seesPrices && numbers && "@2xl:grid-cols-[minmax(0,1fr)_4.5rem_7rem_8rem_2.75rem]",
    !seesPrices && !numbers && "@2xl:grid-cols-[minmax(0,1fr)_7rem_8rem_2.75rem]",
  );
  const cellClass = (column: ColumnName) => clsx(column !== shown && "hidden @2xl:block");

  const set = (name: ColumnName, next: Change, id: string) =>
    change((now) =>
      now.map((one) => (one.id === id ? { ...one, [name]: applyChange(next, one[name]) } : one)),
    );
  return (
    <div className="@container">
      {shown && (
        <div className="mb-2 @2xl:hidden">
          <Segments
            label={labels.columns}
            value={shown}
            onChange={(next) => setChosen({ column: next, after: market.wanted })}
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
            <span className="font-medium">{labels.all}</span>
            {seesPrices && <PriceForAll variants={variants} className={cellClass("price")} />}
            {numbers && (
              <>
                <span className={cellClass("stock")} />
                {written.map((column) => (
                  <span key={column} className={cellClass(column)} />
                ))}
                <Menu
                  align="end"
                  trigger={
                    <IconButton label={countText.more(labels.all)}>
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
                    {countText.allEndless}
                  </MenuItem>
                </Menu>
              </>
            )}
          </div>
        )}
        <ul className="divide-line divide-y">
          {variants.map((variant, index) => (
            <VariantRow
              key={variant.id}
              variant={variant}
              path={`${path}.${index + 1}`}
              rowClass={rowClass}
              cellClass={cellClass}
              changeWithUndo={changeWithUndo}
              onChange={(column, value) => set(column, value, variant.id)}
            />
          ))}
        </ul>
      </div>
    </div>
  );
}

function PriceForAll({ variants, className }: { variants: readonly Item[]; className: string }) {
  const { pricing, product, canPrice } = useNumbers();
  const labels = useWords(variantWords);
  const fieldText = useWords(fieldWords);
  const text = useWords(words);
  const ids = variants.map(({ id }) => id);
  const prices = new Map(ids.map((id) => [id, pricing.value(id, "price")]));
  const [before, setBefore] = useState<ReadonlyMap<string, Amount>>(new Map());
  const [firstId = ""] = ids;
  // Undefined is a wrong price, and not the same as none.
  const first = pricing.value(firstId, "price");
  const { unread, target } = pricing.inputOf(firstId, "price");
  const same = ids.every(
    (id) =>
      prices.get(id)?.$money[0] === first?.$money[0] &&
      (prices.get(id) === undefined) === (first === undefined) &&
      pricing.inputOf(id, "price").unread === unread,
  );
  function offerUndo() {
    if (![...before].some(([id, price]) => price && price.$money[0] !== prices.get(id)?.$money[0]))
      return;
    toasts.add({
      title: labels.sameForAll,
      actionProps: {
        children: fieldText.undo,
        onClick: () => {
          for (const [id, price] of before) pricing.type(product, [id], "price", price);
        },
      },
    });
  }

  return (
    <span className={className} onFocus={() => setBefore(prices)} onBlur={offerUndo}>
      {canPrice && (
        <AmountInput
          label={`${labels.all}, ${text.columns.price}`}
          column="price"
          currency={pricing.currency}
          value={same ? first : null}
          unread={unread}
          target={`all ${target}`}
          onChange={(next, text) => pricing.type(product, ids, "price", next, text)}
        />
      )}
    </span>
  );
}

interface VariantRowProps extends Pick<VariantTableProps, "path" | "changeWithUndo"> {
  variant: Item;
  rowClass: string;
  cellClass: (column: ColumnName) => string;
  onChange: (column: ColumnName, value: string | null) => void;
}

function VariantRow({
  variant,
  path,
  rowClass,
  cellClass,
  changeWithUndo,
  onChange,
}: VariantRowProps) {
  const labels = useWords(variantWords);
  const fieldText = useWords(fieldWords);
  const text = useWords(words);
  const { problems } = useEditing();
  const { pricing, product, canPrice, seesPrices, stock: numbers } = useNumbers();
  const [expanded, setExpanded] = useState(false);
  const name = nameOfVariant(variant);
  const price = pricing.value(variant.id, "price");
  const recommended = pricing.value(variant.id, "recommended");
  const problem = price ? undefined : problems.get(`${path}.price`)?.message;
  const image = readImage(variant.image);
  const takeOut: How = (now) => now.filter(({ id }) => id !== variant.id);
  return (
    <li className="py-1.5 pl-3">
      <div className={rowClass}>
        <span className="flex min-w-0 items-center gap-2.5">
          {image && <img src={image.url} alt="" className="size-8 shrink-0 rounded object-cover" />}
          <span className="min-w-0 wrap-anywhere">{name || fieldText.newItem}</span>
        </span>
        {seesPrices && (
          <span className={cellClass("price")} data-price={variant.id}>
            <AmountInput
              label={`${name}, ${text.columns.price}`}
              column="price"
              currency={pricing.currency}
              value={price}
              {...pricing.inputOf(variant.id, "price")}
              readOnly={!canPrice}
              error={problem}
              onChange={(next, text) => pricing.type(product, [variant.id], "price", next, text)}
            />
          </span>
        )}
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
              onChange={({ target }) => onChange(column, target.value || null)}
              className={controlClass}
            />
          </span>
        ))}
        <RowMenu
          name={name}
          variant={variant.id}
          onRecommend={() => setExpanded(true)}
          onTakeOut={() => changeWithUndo(fieldText.removed(name), takeOut)}
        />
      </div>
      {seesPrices && (recommended !== null || expanded) && (
        <div className="mt-2">
          <AmountInput
            label={`${name}, ${text.columns.recommended}`}
            currency={pricing.currency}
            value={recommended}
            {...pricing.inputOf(variant.id, "recommended")}
            help={text.recommendedHelp}
            readOnly={!canPrice}
            onChange={(next, text) => {
              setExpanded(true);
              pricing.type(product, [variant.id], "recommended", next, text);
            }}
          />
        </div>
      )}
      {numbers && <StockNote numbers={numbers} variant={variant.id} />}
      {problem && (
        <p className="text-danger mt-1 text-sm">{canPrice ? problem : labels.needsPrice}</p>
      )}
    </li>
  );
}
