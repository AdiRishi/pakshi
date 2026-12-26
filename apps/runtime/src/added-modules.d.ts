import type { Added } from "@repo/module/host";

declare const added: Added & { readonly studioPages?: Readonly<Record<string, string>> };
export default added;
