export { readRange, type ByteRange } from "./range.ts";
export {
  readSetting,
  selectSiteSettings,
  settingPattern,
  settingPrefix,
  settingTypes,
  siteSettingName,
  type SettingType,
  type SettingValue,
  type SiteSettings,
} from "./settings.ts";

export type Json = null | boolean | number | string | readonly Json[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: Json;
}

/** Who the visitor is. The Runtime verifies the cookie and the guest credential. */
export interface Credentials {
  readonly cookie?: string | undefined;
  readonly guest?: string | undefined;
  /** The `CF-Connecting-IP` header. Modules use it to limit abuse. */
  readonly address?: string | undefined;
}

export interface ModuleCall {
  readonly module: string;
  readonly operation: string;
  readonly input: Json;
  readonly credentials?: Credentials | undefined;
}

/** The site's only connection to the Runtime. */
export interface ModuleBinding {
  invoke(call: ModuleCall): Promise<Json>;
  /** Passes on a whole request, such as an upload or a file. */
  request(module: string, request: Request, credentials?: Credentials): Promise<Response>;
}

/** The Runtime's only way to run the site's own code, such as `schedule:weekly-report`. */
export interface SiteCall {
  readonly handler: string;
  readonly input: Json;
  /** The release that must answer. The Site Worker refuses a call meant for another one. */
  readonly release?: string | undefined;
}
