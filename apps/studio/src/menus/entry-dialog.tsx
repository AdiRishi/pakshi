import { readLink } from "@repo/definition/values";
import { FormDialog, PickField, RadioField, TextField, useForm, type Found } from "@repo/ui";

import { findPages, pageOfValue, valueOfPage } from "../content/find-pages.ts";
import { useWords } from "../i18n/words.ts";
import { useSite, useSiteLanguageName } from "../shell/site.ts";
import type { Link } from "./entries.ts";
import { words } from "./words.ts";

const longest = 100;

interface Values {
  kind: "page" | "address" | "nothing";
  page: Found | null;
  [text: `label ${string}` | `address ${string}`]: string;
}

interface EntryDialogProps {
  title: string;
  entry: Link | undefined;
  /** What the page is called that it leads to now. */
  pageTitle: string | undefined;
  /** On the first level, and nothing is below it. */
  canBeHeading: boolean;
  /** Gets the entry, and the page that somebody picked just now. */
  onDone: (entry: Link, picked: Found | null) => void;
  onClose: () => void;
}

/** Where an entry leads and what it says. It goes online with the rest of the menu. */
export function EntryDialog({
  title,
  entry,
  pageTitle,
  canBeHeading,
  onDone,
  onClose,
}: EntryDialogProps) {
  const text = useWords(words);
  const { languages } = useSite();
  const [first] = languages;
  const languageName = useSiteLanguageName();
  const { label, to = null } = entry ?? {};
  const textsOf = (part: "label" | "address", texts: Readonly<Record<string, string>> | null) =>
    Object.fromEntries(
      languages.map((language) => [`${part} ${language}` as const, texts?.[language] ?? ""]),
    );
  const written = (part: "label" | "address", values: Values) =>
    Object.fromEntries(
      languages.flatMap((language) => {
        const own = values[`${part} ${language}`]?.trim();
        return own ? [[language, own] as const] : [];
      }),
    );
  const form = useForm<Values>({
    saved: {
      ...textsOf("label", label ?? null),
      ...textsOf("address", to && "address" in to ? to.address : null),
      kind: !entry || (to && "id" in to) ? "page" : to ? "address" : "nothing",
      page: to && "id" in to ? { value: valueOfPage(to), label: pageTitle ?? text.untitled } : null,
    },
    check: (values) => ({
      ...(values.kind === "page" && !values.page && { page: text.required }),
      ...(values.kind === "address" &&
        !written("address", values)[first] && { [`address ${first}`]: text.required }),
      ...(values.kind !== "page" &&
        !written("label", values)[first] && { [`label ${first}`]: text.required }),
      ...(values.kind === "address" &&
        Object.fromEntries(
          Object.entries(written("address", values)).flatMap(([language, one]) =>
            readLink(one) === null ? [[`address ${language}`, text.wrongAddress]] : [],
          ),
        )),
      ...Object.fromEntries(
        Object.entries(written("label", values)).flatMap(([language, own]) =>
          own.length > longest ? [[`label ${language}`, text.tooLong]] : [],
        ),
      ),
    }),
    save: async (values) => {
      const { kind, page } = values;
      const own = written("label", values);
      const targets = {
        page: () => (page ? pageOfValue(page.value) : null),
        address: () => ({ address: written("address", values) }),
        nothing: () => null,
      };
      onDone(
        {
          id: entry?.id ?? crypto.randomUUID(),
          label: Object.keys(own).length ? own : null,
          to: targets[kind](),
        },
        kind === "page" ? page : null,
      );
    },
  });
  const { kind, page } = form.values;
  const isPage = kind === "page";
  const hintFor = (language: string, hint?: string) =>
    language === first ? hint : text.sameAsFirst(languageName(first));
  return (
    <FormDialog
      isOpen
      isBeside
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={title}
      submit={entry ? text.done : text.addDone}
    >
      <RadioField
        label={text.kind}
        choices={[
          { value: "page" as const, label: text.kinds.page },
          { value: "address" as const, label: text.kinds.address },
          ...(canBeHeading ? [{ value: "nothing" as const, label: text.toNothing }] : []),
        ]}
        value={kind}
        onChange={(next) => form.change("kind", next ?? "page")}
      />
      {isPage && (
        <PickField
          {...form.field("page")}
          isRequired
          label={text.page}
          search={findPages}
          placeholder={text.findPage}
        />
      )}
      {kind === "address" &&
        languages.map((language) => (
          <TextField
            key={language}
            {...form.field(`address ${language}`)}
            isRequired={language === first}
            label={languages.length > 1 ? text.addressIn(languageName(language)) : text.address}
            hint={hintFor(
              language,
              languages.length > 1
                ? `${text.addressHint} ${text.addressWithLanguage}`
                : text.addressHint,
            )}
          />
        ))}
      {languages.map((language) => (
        <TextField
          key={language}
          {...form.field(`label ${language}`)}
          isRequired={!isPage && language === first}
          lang={language}
          label={languages.length > 1 ? text.labelIn(languageName(language)) : text.label}
          hint={isPage ? text.labelHint : hintFor(language)}
          {...(isPage && page && language === first && { placeholder: page.label })}
        />
      ))}
    </FormDialog>
  );
}
