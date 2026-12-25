import type { SiteDefinition } from "../site.ts";

const works = (use: () => void) => {
  try {
    use();
    return true;
  } catch {
    return false;
  }
};

export const checkTimeZone = ({ timeZone }: Pick<SiteDefinition, "timeZone">) =>
  works(() => new Intl.DateTimeFormat("en", { timeZone }))
    ? []
    : [`"${timeZone}" isn't a time zone. Use a name such as "Asia/Kolkata".`];

export function checkLanguages({ languages }: Pick<SiteDefinition, "languages">) {
  const problems = languages
    .filter((language) => !works(() => Intl.getCanonicalLocales(language)))
    .map((language) => `"${language}" isn't a language. Use a code such as "en-GB" or "fr".`);
  const twice = languages.find((language, index) => languages.indexOf(language) !== index);
  return twice === undefined
    ? problems
    : [...problems, `languages has "${twice}" twice. Remove one of them.`];
}
