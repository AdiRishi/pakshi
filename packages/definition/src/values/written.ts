const inName = "[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+";
const inDomain = "(?!-)[A-Za-z0-9-]+(?<!-)";
const emailAddress = new RegExp(
  String.raw`^${inName}(?:\.${inName})*@(?:${inDomain}\.)+(?:[A-Za-z]{2,}|[Xx][Nn]--[A-Za-z0-9-]+(?<!-))$`,
  "u",
);

/**
 * Whether an email could arrive there, and somebody could sign in with it. Only sending one shows that
 * it does. A domain in another script needs its `xn--` form, into which browsers turn it.
 */
export const isEmailAddress = (text: string) => text.length <= 254 && emailAddress.test(text);

/** The part after @ in a sign-in rule. */
export const isEmailDomain = (domain: string) =>
  domain === domain.toLowerCase() && isEmailAddress(`a@${domain}`);

/** One mailbox has many addresses: with something after a plus, and at Google with dots anywhere. */
export function inboxOf(address: string) {
  const [local = "", domain = ""] = address.toLowerCase().split("@");
  const [name = ""] = local.split("+");
  return domain === "gmail.com" || domain === "googlemail.com"
    ? `${name.replaceAll(".", "")}@gmail.com`
    : `${name}@${domain}`;
}

/** Whether a text looks like what its field is for. */
export const fitsFormat = {
  email: isEmailAddress,
  phone: (text: string) => /^\+?[\d\s().-]{5,}$/u.test(text),
  url: (text: string) => /^https?:\/\/[^\s/]+\S*$/u.test(text),
};

/** Turns digits of any script into 0 to 9. In each script, all ten follow each other. */
export const plainDigits = (text: string) =>
  text.normalize("NFKC").replaceAll(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0) ?? 0;
    let zero = code;
    while (code - zero < 9 && /\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
    return String(code - zero);
  });
