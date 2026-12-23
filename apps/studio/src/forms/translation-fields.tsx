import { useId } from "react";
import { useTranslation } from "react-i18next";

import { controlClass, Field } from "../components/field.tsx";
import { hasChoices, type Row, type Texts } from "./rows.ts";

interface TranslationFieldsProps {
  row: Row;
  original: string;
  language: string;
  onChange: (row: Row) => void;
}

/** Holds only the words of a row. Everything else is the same in every language. */
export function TranslationFields({ row, original, language, onChange }: TranslationFieldsProps) {
  const { t } = useTranslation();
  const languages = { original, language };
  if (row.kind === "step") {
    return (
      <Translation
        {...languages}
        label={t("forms.step.title")}
        texts={row.title}
        onChange={(title) => onChange({ ...row, title })}
      />
    );
  }
  const choices = hasChoices(row.control)
    ? row.choices.filter(({ label }) => label[original]?.trim())
    : [];
  return (
    <div className="grid gap-6">
      <Translation
        {...languages}
        label={t("forms.field.label")}
        texts={row.label}
        onChange={(label) => onChange({ ...row, label })}
      />
      <Translation
        {...languages}
        label={t("forms.field.help")}
        texts={row.help}
        onChange={(help) => onChange({ ...row, help })}
      />
      {choices.length > 0 && (
        <fieldset>
          <legend className="mb-1.5 font-medium">{t("forms.field.options")}</legend>
          <ul className="grid gap-3 sm:gap-2">
            {choices.map((choice) => (
              <li key={choice.key}>
                <TranslatedChoice
                  {...languages}
                  texts={choice.label}
                  onChange={(label) =>
                    onChange({
                      ...row,
                      choices: row.choices.map((item) =>
                        item.key === choice.key ? { ...item, label } : item,
                      ),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </div>
  );
}

interface TranslationProps {
  texts: Texts;
  original: string;
  language: string;
  onChange: (texts: Texts) => void;
}

function Translation({
  label,
  texts,
  original,
  language,
  onChange,
}: TranslationProps & { label: string }) {
  const id = useId();
  return (
    <Field label={label}>
      {(control) => (
        <>
          {texts[original] && (
            <p
              id={`${id}-original`}
              lang={original}
              className="bg-mist rounded-lg px-3 py-2 wrap-anywhere"
            >
              {texts[original]}
            </p>
          )}
          <input
            {...control}
            aria-describedby={texts[original] ? `${id}-original` : undefined}
            lang={language}
            value={texts[language] ?? ""}
            onChange={({ target }) => onChange({ ...texts, [language]: target.value })}
            className={controlClass}
          />
        </>
      )}
    </Field>
  );
}

function TranslatedChoice({ texts, original, language, onChange }: TranslationProps) {
  const id = useId();
  return (
    <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2 sm:items-center">
      <label htmlFor={id} lang={original} className="wrap-anywhere">
        {texts[original]}
      </label>
      <input
        id={id}
        lang={language}
        value={texts[language] ?? ""}
        onChange={({ target }) => onChange({ ...texts, [language]: target.value })}
        className={controlClass}
      />
    </div>
  );
}
