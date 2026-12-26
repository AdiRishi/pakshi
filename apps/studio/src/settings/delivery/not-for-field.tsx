import { TextField, useFormat, type FormField } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";

import { ask } from "../../api.ts";
import { useSettled } from "../../components/use-settled.ts";
import { useWords } from "../../i18n/words.ts";
import { words } from "./words.ts";

/** The server takes no more at once. */
const mostTags = 50;

/** Tags of products that a delivery doesn't take, with how many products have each. */
export function NotForField({ field }: { field: FormField<string> }) {
  const text = useWords(words);
  const { number } = useFormat();
  const tags = useSettled(field.value)
    .split(",")
    .filter((tag) => tag.trim() !== "")
    .slice(0, mostTags);
  const { data = [] } = useQuery({
    ...ask("shop.count_tagged", { tags }),
    enabled: tags.length > 0,
    placeholderData: keepPreviousData,
  });
  return (
    <div className="grid gap-1.5">
      <TextField label={text.notFor} hint={text.notForHint} {...field} />
      <ul aria-live="polite" className="text-xs">
        {tags.length > 0 &&
          data.map(({ tag, products }) => (
            <li key={tag} className={products ? "text-muted-foreground" : "text-destructive"}>
              {text.tagged(tag, products, number(products))}
            </li>
          ))}
      </ul>
    </div>
  );
}
