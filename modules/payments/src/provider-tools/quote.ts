import * as Schema from "effect/Schema";

import type { Checkout } from "../provider/index.ts";

export const quoteMetadata = ({ quotedAt }: Checkout): Record<string, string> =>
  quotedAt === undefined ? {} : { pakshi_quoted_at: String(quotedAt) };

const milliseconds = Schema.is(Schema.String.check(Schema.isPattern(/^[1-9]\d{0,14}$/u)));

export const quoteTime = (value: Schema.Json | undefined): Pick<Checkout, "quotedAt"> =>
  milliseconds(value) ? { quotedAt: Number(value) } : {};
