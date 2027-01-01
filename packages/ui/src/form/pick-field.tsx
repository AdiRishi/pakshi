import { useAsyncOptions } from "@ui-sdk/react/async-options";
import {
  Combobox,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxContent,
  ComboboxCreate,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxStatus,
  ComboboxTrigger,
} from "@ui-sdk/react/combobox";
import { Plus, X } from "lucide-react";
import { use } from "react";

import { useUi } from "../app/context.ts";
import { useLatest } from "../app/use-latest.ts";
import type { Choice } from "./choice-field.tsx";
import { Field, frameOf, type FieldProps } from "./field.tsx";
import { ReceivingContext } from "./unreadable.tsx";

/** Something to pick, such as a customer. */
export interface Found extends Choice {
  /** What tells two with the same name apart, such as an email address. */
  readonly hint?: string;
}

export interface FoundPage {
  readonly items: Found[];
  readonly hasMore: boolean;
}

/**
 * Asks the server. An empty text asks for what to show first, and the first page is 0. The signal ends
 * it when somebody has typed on.
 */
export type SearchFound = (
  text: string,
  options: { readonly signal: AbortSignal; readonly page: number },
) => Promise<FoundPage>;

interface SearchProps {
  search: SearchFound;
  placeholder?: string;
  /** Makes what somebody typed, if it isn't there yet. */
  onCreate?: (text: string) => Promise<Found>;
}

/** What both fields share: the answers of the server, and the list that shows them. */
function useFound(
  { search, onCreate }: SearchProps,
  chosen: readonly Found[],
  onPick: (made: Found) => void,
) {
  const { texts } = useUi();
  const found = useAsyncOptions(search);
  const known = [...chosen, ...found.items];
  const pick = useLatest(onPick);
  const receive = use(ReceivingContext);
  const create =
    onCreate &&
    (async (text: string) => {
      let discarded = false;
      const finish = receive?.(() => {
        discarded = true;
      });
      try {
        const made = await onCreate(text);
        if (!discarded) pick.read()(made);
      } finally {
        finish?.();
      }
    });
  const list = (
    <ComboboxContent>
      <ComboboxList>
        {found.items.map(({ value, label, hint }) => (
          <ComboboxItem key={value} value={value} label={label}>
            <span className="min-w-0 flex-1 py-1">
              {label}
              {hint !== undefined && <span className="text-muted-foreground block">{hint}</span>}
            </span>
            <ComboboxItemIndicator />
          </ComboboxItem>
        ))}
        {create && found.status === "idle" && (
          <ComboboxCreate onCreate={create}>
            {({ query }) => (
              <>
                <Plus aria-hidden />
                {texts.pick.create(query)}
              </>
            )}
          </ComboboxCreate>
        )}
      </ComboboxList>
      <ComboboxStatus className="text-muted-foreground px-2 py-1.5 empty:hidden">
        {({ status, loading, count }) => {
          if (status === "error") return texts.pick.failed;
          if (loading) return texts.pick.searching;
          return count ? null : texts.pick.nothing;
        }}
      </ComboboxStatus>
    </ComboboxContent>
  );
  return {
    list,
    find: (value: string | null) => known.find((one) => one.value === value) ?? null,
    options: {
      items: found.items,
      filter: false as const,
      status: found.status,
      itemToLabel: (value: string) => known.find((one) => one.value === value)?.label ?? "",
      onLoadMore: found.loadMore,
      announcement: texts.results,
      presentation: "auto" as const,
      onQueryChange: found.setQuery,
      onOpenChange: (isOpen: boolean) => {
        // Before anybody types, the list has what to show first.
        if (isOpen && found.status === "idle" && !found.items.length) found.reload();
      },
    },
  };
}

type PickFieldProps = FieldProps<Found | null> & SearchProps;

/** One of many that only the server knows. */
export function PickField({ search, placeholder, onCreate, ...field }: PickFieldProps) {
  const { texts } = useUi();
  const { list, find, options } = useFound(
    { search, onCreate },
    field.value ? [field.value] : [],
    field.onChange,
  );
  return (
    <Field {...frameOf(field)}>
      <Combobox
        {...options}
        value={field.value?.value ?? null}
        onValueChange={(value) => field.onChange(find(value))}
      >
        <div>
          <ComboboxInput
            placeholder={placeholder ?? texts.pick.search}
            aria-required={field.isRequired}
          />
          <ComboboxTrigger aria-label={texts.pick.open(field.label)} />
        </div>
        {list}
      </Combobox>
    </Field>
  );
}

type PickSeveralFieldProps = FieldProps<readonly Found[]> & SearchProps;

/** Any number of many that only the server knows. */
export function PickSeveralField({
  search,
  placeholder,
  onCreate,
  ...field
}: PickSeveralFieldProps) {
  const { texts } = useUi();
  const { list, find, options } = useFound({ search, onCreate }, field.value, (made) =>
    field.onChange([...field.value, made]),
  );
  return (
    <Field {...frameOf(field)}>
      <Combobox
        multiple
        {...options}
        value={field.value.map(({ value }) => value)}
        onValueChange={(values) => field.onChange(values.map(find).filter((one) => one !== null))}
      >
        <ComboboxChips>
          {field.value.map(({ value, label }) => (
            <ComboboxChip key={value} value={value}>
              {label}
              <ComboboxChipRemove aria-label={texts.pick.remove(label)}>
                <X aria-hidden />
              </ComboboxChipRemove>
            </ComboboxChip>
          ))}
          <ComboboxInput
            placeholder={placeholder ?? texts.pick.search}
            aria-required={field.isRequired}
          />
        </ComboboxChips>
        {list}
      </Combobox>
    </Field>
  );
}
