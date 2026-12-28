import { nameOfThing } from "@repo/definition/values";
import { StaffRefusal } from "@repo/staff-client";
import { Button, Dialog, FormDialog, Loaded, NumberField, PickField, useForm } from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useState } from "react";

import { api, ask, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import type { Stock } from "../data.ts";
import { searchItems, useItems, type Item } from "./items.ts";
import { words } from "./words.ts";

interface RecipeProps {
  sold: Stock;
  close: () => void;
}

/** What leaves the shelf when somebody buys one: a single item, or everything that is in a kit. */
export function Recipe({ sold, close }: RecipeProps) {
  const text = useWords(words);
  const query = useQuery({
    ...ask("stock.components", { variant: sold.variant }),
    // Another answer would change the rows while somebody edits them.
    staleTime: Infinity,
    gcTime: 0,
  });
  const { itemOf, query: items } = useItems(query.data?.components.map(({ item }) => item) ?? []);
  if (query.data && items.data)
    return <RecipeForm sold={sold} close={close} recipe={query.data} itemOf={itemOf} />;
  return (
    <Dialog isOpen onOpenChange={close} title={text.recipe} description={nameOfThing(sold)}>
      <Loaded from={query.isLoadingError ? query : items}>{() => null}</Loaded>
    </Dialog>
  );
}

interface Part {
  readonly item: string;
  readonly name: string;
  readonly units: number | null;
}

function RecipeForm({
  sold,
  close,
  recipe,
  itemOf,
}: RecipeProps & {
  recipe: Answer<"stock.components">;
  itemOf: (id: string) => Item | undefined;
}) {
  const text = useWords(words);
  const client = useQueryClient();
  const [revision, setRevision] = useState(recipe.revision);
  /** Names each new item, so that adding it again after a lost answer makes no second one. */
  const [made] = useState(() => new Map<string, string>());
  const nameOf = (id: string) => itemOf(id)?.name ?? text.unnamed;
  const form = useForm<{ parts: readonly Part[] }>({
    saved: {
      parts: recipe.components.map(({ item, units }) => ({ item, units, name: nameOf(item) })),
    },
    check: ({ parts }) => ({
      parts: parts.length ? undefined : text.needsPart,
      ...Object.fromEntries(
        parts.flatMap(({ units }, index) =>
          units === null ? [[`parts.${index}.units`, text.howMany]] : [],
        ),
      ),
    }),
    save: async ({ parts }) => {
      const components = parts.flatMap(({ item, units }) =>
        units === null ? [] : [{ item, units }],
      );
      try {
        await api.call("stock.set_components", { variant: sold.variant, revision, components });
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        const now = await client.query({
          ...ask("stock.components", { variant: sold.variant }),
          staleTime: 0,
        });
        const same = (some: Answer<"stock.components">["components"]) =>
          JSON.stringify(some.toSorted((one, other) => one.item.localeCompare(other.item)));
        // The answer to an earlier try got lost, and it did what they wanted.
        if (same(now.components) !== same(components)) {
          setRevision(now.revision);
          const list = now.components
            .map(({ item, units }) => `${nameOf(item)} × ${units}`)
            .join(", ");
          return { problem: text.recipeChanged(list) };
        }
      }
      await refreshShopAndMoney(client);
      return undefined;
    },
  });
  const { parts } = form.values;
  const change = (next: readonly Part[]) => form.change("parts", next);
  const add = ({ value: item, label: name }: { value: string; label: string }) => {
    if (!parts.some((part) => part.item === item)) change([...parts, { item, name, units: 1 }]);
  };
  return (
    <FormDialog
      isOpen
      onOpenChange={close}
      title={text.recipe}
      description={nameOfThing(sold)}
      form={form}
      submit={text.saveRecipe}
      done={text.saved}
      isWide
    >
      <p className="text-muted-foreground">{text.recipeWhy}</p>
      <ul aria-label={text.recipe} className="divide-border divide-y">
        {parts.map((part, index) => (
          <li key={part.item} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1 wrap-anywhere">{part.name}</span>
            <NumberField
              label={text.numberOf(text.eachTime, part.name)}
              isLabelHidden
              min={1}
              value={part.units}
              onChange={(units) =>
                change(parts.map((one) => (one.item === part.item ? { ...one, units } : one)))
              }
              error={form.mistakeAt(`parts.${index}.units`)}
            />
            <Button
              isIconOnly
              variant="quiet"
              label={text.leaveOut(part.name)}
              icon={<X aria-hidden />}
              onAction={() => change(parts.filter(({ item }) => item !== part.item))}
            />
          </li>
        ))}
      </ul>
      <PickField
        label={text.addPart}
        hint={text.addPartWhy}
        value={null}
        onChange={(found) => found && add(found)}
        error={form.field("parts").error}
        search={async (typed, options) => {
          const { items, hasMore } = await searchItems(typed, options);
          return {
            hasMore,
            items: items.map(({ id, name, sku }) => ({
              value: id,
              label: name ?? text.unnamed,
              ...(sku !== null && { hint: sku }),
            })),
          };
        }}
        onCreate={async (typed) => {
          const name = typed.trim();
          const once = made.get(name) ?? crypto.randomUUID();
          made.set(name, once);
          const { id } = await api.call("stock.create_item", { name, once });
          return { value: id, label: name };
        }}
      />
    </FormDialog>
  );
}
