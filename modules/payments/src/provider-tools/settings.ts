import type * as Redacted from "effect/Redacted";

/** The names of the values that a provider needs, each with a sentence on where to find it. */
export type ProviderSettings = { readonly [name: string]: string };

/** The values, as Pakshi keeps them. */
export type SettingValues<Settings extends ProviderSettings> = {
  readonly [Name in keyof Settings]: Redacted.Redacted;
};
