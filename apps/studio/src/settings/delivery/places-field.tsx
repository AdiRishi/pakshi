import { ChecksField, PickSeveralField, type Choice, type FieldProps } from "@repo/ui";

/** So many boxes are still quicker to read than a list to search in. */
const mostBoxes = 8;

interface PlacesFieldProps extends FieldProps<readonly string[]> {
  choices: readonly Choice[];
}

/** Some countries, states or zones. */
export function PlacesField({ choices, ...field }: PlacesFieldProps) {
  if (choices.length <= mostBoxes) return <ChecksField choices={choices} {...field} />;
  return (
    <PickSeveralField
      {...field}
      value={choices.filter(({ value }) => field.value.includes(value))}
      onChange={(chosen) => field.onChange(chosen.map(({ value }) => value))}
      search={async (text) => {
        const begins = text.trim().toLocaleLowerCase();
        const items = choices.filter(({ label }) => label.toLocaleLowerCase().includes(begins));
        return { items, hasMore: false };
      }}
    />
  );
}
