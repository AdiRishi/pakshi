import type { Refusal, TextLanguage, Words } from "@repo/runtime";

/** What a refusal says to staff. Its own message is for whoever wrote the site's code. */
export const plainWords = (refusal: Refusal): Words => ({
  en: linesIn(refusal, "en"),
  fr: linesIn(refusal, "fr"),
});

function linesIn({ message, words, problems = [] }: Refusal, speech: TextLanguage) {
  if (!problems.length) return words?.[speech] ?? message;
  const names = new Intl.DisplayNames([speech], { type: "language" });
  return problems
    .map((one) => {
      const place =
        one.language === undefined
          ? one.label
          : `${one.label} (${names.of(one.language) ?? one.language})`;
      const colon = speech === "fr" ? " :" : ":";
      return `${place}${colon} ${one.words?.[speech] ?? one.message}`;
    })
    .join("\n");
}
