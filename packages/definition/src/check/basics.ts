import type { SiteDefinition } from "../site/site.ts";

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

/** `Intl` also accepts a word such as "english" as a language. */
const isLanguage = (language: string) =>
  /^[a-z]{2,3}(?:-|$)/iu.test(language) && works(() => Intl.getCanonicalLocales(language));

export function checkLanguages({ languages }: Pick<SiteDefinition, "languages">) {
  const problems = languages
    .filter((language) => !isLanguage(language))
    .map((language) => `"${language}" isn't a language. Use a code such as "en-GB" or "fr".`);
  const twice = languages.find((language, index) => languages.indexOf(language) !== index);
  return twice === undefined
    ? problems
    : [...problems, `languages has "${twice}" twice. Remove one of them.`];
}

/** Cloudflare and the command line only take such a name. */
export const checkSecrets = ({ secrets }: Pick<SiteDefinition, "secrets">) =>
  secrets
    .filter((name) => !/^[A-Z][A-Z0-9_]*$/u.test(name))
    .map(
      (name) =>
        `"${name}" can't be a secret. Use capital letters, numbers and underscores, such as SMS_KEY.`,
    );
