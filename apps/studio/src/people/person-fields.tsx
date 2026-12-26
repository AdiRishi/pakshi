import type { Fields } from "@repo/definition";
import { SelectField } from "@repo/ui";

import type { Titles } from "../fields/describe.ts";
import { readText } from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { RecordFields } from "../records/record-fields.tsx";
import type { RecordForm } from "../records/use-record-form.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import { useHasLanguages } from "./fields.ts";
import { words } from "./words.ts";

interface PersonFieldsProps {
  about: Fields;
  own: Fields;
  form: RecordForm;
  titles: Titles;
}

/** What Pakshi keeps about somebody, and then what the site does. */
export function PersonFields({ about, own, form, titles }: PersonFieldsProps) {
  const text = useWords(words);
  const { languages } = useSite();
  const languageName = useSiteLanguageName();
  const hasLanguages = useHasLanguages();
  const shared = { collection: "accounts", area: "accounts", form, titles } as const;
  return (
    <>
      <RecordFields {...shared} fields={about} />
      {hasLanguages && (
        <SelectField
          {...form.field("language")}
          label={text.language}
          choices={languages.map((value) => ({ value, label: languageName(value) }))}
          none={text.isEmpty}
          value={readText(form.values["language"]) ?? null}
        />
      )}
      {Object.keys(own).length > 0 && <RecordFields {...shared} fields={own} />}
    </>
  );
}
