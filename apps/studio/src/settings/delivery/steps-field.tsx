import { Button, GroupField, MoneyField, NumberField, type FormField } from "@repo/ui";
import { Plus, X } from "lucide-react";

import { useWords } from "../../i18n/words.ts";
import { newStep, type PricedBy, type Step } from "./steps.ts";
import { words } from "./words.ts";

interface StepsFieldProps {
  by: Exclude<PricedBy, "order">;
  currency: string;
  field: FormField<readonly Step[]>;
  /** What is wrong with one of them, such as "0.price". */
  mistakeAt: (path: string) => string | undefined;
}

/** Prices by weight or by value, each up to a limit. */
export function StepsField({ by, currency, field, mistakeAt }: StepsFieldProps) {
  const text = useWords(words);
  const { value: steps, onChange, error, onTakeTheirs } = field;
  const change = (key: string, part: Partial<Step>) =>
    onChange(steps.map((step) => (step.key === key ? { ...step, ...part } : step)));
  return (
    <GroupField
      label={text.steps}
      hint={text.stepsHint[by]}
      error={error}
      onTakeTheirs={onTakeTheirs}
    >
      <ul className="border-border divide-border divide-y border-y">
        {steps.map(({ key, upTo, price }, index) => {
          const limit = {
            label: text.upTo,
            value: upTo,
            onChange: (next: number | null) => change(key, { upTo: next }),
            error: mistakeAt(`${index}.upTo`),
          };
          return (
            <li key={key} className="flex items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                {by === "weight" ? (
                  <NumberField {...limit} min={1} unit="g" />
                ) : (
                  <MoneyField {...limit} currency={currency} />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <MoneyField
                  label={text.price}
                  currency={currency}
                  value={price}
                  onChange={(next) => change(key, { price: next })}
                  error={mistakeAt(`${index}.price`)}
                  isRequired
                />
              </div>
              <div className="mt-6">
                <Button
                  label={text.removeStep}
                  about={String(index + 1)}
                  variant="quiet"
                  isIconOnly
                  icon={<X aria-hidden />}
                  isDisabled={steps.length === 1}
                  onAction={() => onChange(steps.filter((step) => step.key !== key))}
                />
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-2">
        <Button
          label={text.addStep}
          icon={<Plus aria-hidden />}
          onAction={() => onChange([...steps, newStep()])}
        />
      </div>
    </GroupField>
  );
}
