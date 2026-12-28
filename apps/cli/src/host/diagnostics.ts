import { CloudflareError } from "@repo/deploy/shared";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const hasStderr = Schema.is(Schema.Struct({ stderr: Schema.String }));
const readFailure = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      error: Schema.Struct({
        kind: Schema.Literal("api"),
        status: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 599 })),
        ),
        errors: Schema.Array(Schema.Struct({ code: Schema.optionalKey(Schema.Int) })),
      }),
    }),
  ),
);

function describe(status: number | undefined, codes: readonly number[]) {
  const details = status ? [`HTTP ${status}`] : [];
  for (const code of codes) details.push(`code ${code}`);
  return details.length ? ` Cloudflare returned ${details.join(", ")}.` : "";
}

export function cloudflareDiagnostic(cause: unknown) {
  if (cause instanceof CloudflareError) return describe(cause.status, cause.codes);
  if (!hasStderr(cause)) return "";
  // In CI, cf reserves the last non-empty stderr line for JSON. Even its messages can contain secrets.
  const failure = readFailure(cause.stderr.trimEnd().split("\n").at(-1));
  if (Option.isNone(failure)) return "";
  const { status, errors } = failure.value.error;
  return describe(
    status,
    errors.flatMap(({ code }) => code ?? []),
  );
}
