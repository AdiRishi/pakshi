import type { AuthOptions, CodeEmail } from "@repo/auth-contract/site";

export const codeLifetimeSeconds = 300;

const english: CodeEmail = {
  subject: "Your verification code",
  text: "Your verification code is {code}. It expires in {minutes} minutes. Never share this code. If you didn't request it, ignore this email.",
};

function wording(languages: string, emails: AuthOptions["codeEmails"]) {
  const available = new Map(
    Object.entries({ en: english, ...emails }).map(([tag, email]) => [tag.toLowerCase(), email]),
  );
  for (const range of languages.toLowerCase().split(",")) {
    const subtags = range.replace(/;.*$/u, "").trim().split("-");
    for (; subtags.length; subtags.pop()) {
      const email = available.get(subtags.join("-"));
      if (email) return email;
    }
  }
  return english;
}

/** Writes the email in the first language of an `Accept-Language` value that the site supports. */
export function codeEmail(code: string, languages: string, emails: AuthOptions["codeEmails"]) {
  const { subject, text } = wording(languages, emails);
  const fill = (words: string) =>
    words.replaceAll("{code}", code).replaceAll("{minutes}", String(codeLifetimeSeconds / 60));
  return { subject: fill(subject), text: fill(text) };
}
