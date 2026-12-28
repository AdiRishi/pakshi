/**
 * What a look at Cloudflare found wrong with a site. The record of the site keeps one of these, and
 * the console says it in the language of whoever reads. Any other trouble is a message of the platform.
 */
export const recordDiffers = "record-differs";
export const runtimeDiffers = "runtime-differs";

const missing = "missing-on-cloudflare:";
export const missingOnCloudflare = (things: readonly string[]) => `${missing}${things.join(", ")}`;

interface Words {
  readonly recordDiffers: string;
  readonly runtimeDiffers: string;
  readonly missingOnCloudflare: (things: string) => string;
}

export function sayTrouble(trouble: string, text: Words) {
  if (trouble === recordDiffers) return text.recordDiffers;
  if (trouble === runtimeDiffers) return text.runtimeDiffers;
  if (trouble.startsWith(missing)) return text.missingOnCloudflare(trouble.slice(missing.length));
  return trouble;
}
