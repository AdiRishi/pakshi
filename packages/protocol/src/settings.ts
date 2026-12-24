/** Every setting of a module starts with this. The host passes them on to the Runtime. */
export function settingPrefix(module: string) {
  return `PAKSHI_${module.replaceAll("-", "").toUpperCase()}_`;
}

const types = {
  text: { expects: "a value that isn't empty", read: (value: string) => value },
  url: {
    expects: "a complete web address, such as https://sms.example/send",
    read: (value: string) =>
      /^https?:$/u.test(URL.parse(value)?.protocol ?? "") ? value : undefined,
  },
  integer: {
    expects: "a whole number",
    read(value: string) {
      const number = Number(value);
      return /^-?\d+$/u.test(value) && Number.isSafeInteger(number) ? number : undefined;
    },
  },
  boolean: {
    expects: "true or false",
    read: (value: string) => (value === "true" ? true : value === "false" ? false : undefined),
  },
};

export type SettingType = keyof typeof types;
export type SettingValue<Type extends SettingType> = NonNullable<
  ReturnType<(typeof types)[Type]["read"]>
>;
/** What the site's own code needs from its operator, by name. */
export type SiteSettings = Readonly<Record<string, SettingType>>;

export const settingTypes = ["text", "url", "integer", "boolean"] as const satisfies SettingType[];
export const settingPattern = /^[A-Z][A-Z0-9_]*$/u;

/** The operator sets this name, and the Site Worker's binding has the same one. */
export function siteSettingName(name: string) {
  return settingPrefix("site") + name;
}

function parse(type: SettingType, value: string | undefined) {
  return value ? types[type].read(value) : undefined;
}

/** The value is private, so no message repeats it. */
function problem(name: string, type: SettingType) {
  return `Set ${siteSettingName(name)} to ${types[type].expects}.`;
}

export function readSetting(name: string, type: SettingType, value: string) {
  const setting = parse(type, value);
  if (setting === undefined) throw new Error(problem(name, type));
  return setting;
}

/** Selects the values this site declares, by their full names. Names each one that is wrong. */
export function selectSiteSettings(
  declared: SiteSettings,
  values: Readonly<Record<string, string | undefined>>,
) {
  const problems: string[] = [];
  const selected: Record<string, string> = {};
  for (const [name, type] of Object.entries(declared)) {
    const value = values[siteSettingName(name)];
    if (value === undefined || parse(type, value) === undefined) problems.push(problem(name, type));
    else selected[siteSettingName(name)] = value;
  }
  if (problems.length) throw new Error(problems.join("\n"));
  return selected;
}
