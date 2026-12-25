import { staffRefusal, type Refusal, type TextLanguage, type Words } from "@repo/module/runtime";

/** What a refusal says to staff. Its own message is for whoever wrote the site's code. */
export const plainWords = (refusal: Refusal): Words => ({
  en: linesIn(refusal, "en"),
  fr: linesIn(refusal, "fr"),
});

/** The same refusal in the words of whoever clicked, without what the site's developer can do. */
export const inPlainWords = (refusal: Refusal) => {
  const { code, collection, fields, problems } = refusal;
  return staffRefusal(code, plainWords(refusal), {
    ...(collection !== undefined && { collection }),
    ...(fields && { fields }),
    ...(problems && { problems }),
  });
};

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
