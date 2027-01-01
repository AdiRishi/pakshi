import { optionLabel } from "@repo/definition/values";
import { SelectField } from "@repo/ui";
import { Plus } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/button.tsx";
import { useWords } from "../../i18n/words.ts";
import { words } from "./variant-words.ts";
import { optionKey, type Option, type variantGrid } from "./variants.ts";

export function OfferVariant({
  grid,
  onOffer,
}: {
  grid: ReturnType<typeof variantGrid>;
  onOffer: (options: readonly Option[]) => void;
}) {
  const labels = useWords(words);
  const [selected, setSelected] = useState<ReadonlyMap<string, string | null>>(new Map());
  if (grid.shortcuts) {
    if (!grid.shortcuts.length) return null;
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{labels.notOffered}</span>
        {grid.shortcuts.map((options) => {
          const name = optionLabel(options.map(({ value }) => value));
          return (
            <Button
              key={optionKey(options)}
              wraps
              icon={<Plus aria-hidden />}
              aria-label={labels.offer(name)}
              onClick={() => onOffer(options)}
            >
              {name}
            </Button>
          );
        })}
      </div>
    );
  }

  const fields = grid.choices.map(({ name, values }) => ({
    name,
    values,
    value: values.length === 1 ? values[0] : values.find((value) => value === selected.get(name)),
  }));
  const options = fields.flatMap(({ name, value }) =>
    value === undefined ? [] : [{ name, value }],
  );
  const complete = options.length === fields.length;
  const offered = complete && grid.offered(options);
  return (
    <fieldset className="grid min-w-0 gap-3">
      <legend className="mb-2 font-medium">{labels.anotherCombination}</legend>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3">
        {fields.map(({ name, values, value }) => (
          <SelectField
            key={name}
            label={name}
            choices={values.map((one) => ({ value: one, label: one }))}
            value={value ?? null}
            onChange={(next) => setSelected((now) => new Map(now).set(name, next))}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          wraps
          icon={<Plus aria-hidden />}
          disabled={!complete || offered}
          onClick={() => onOffer(options)}
        >
          {labels.offerCombination}
        </Button>
        <output className="text-muted-foreground text-sm">
          {offered && labels.alreadyOffered}
        </output>
      </div>
    </fieldset>
  );
}
