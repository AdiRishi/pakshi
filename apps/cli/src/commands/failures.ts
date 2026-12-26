import { type LogLine, readFailures, readRequest } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { withOwnSite } from "../with-site.ts";

const most = 20;

class NoSuchRequest extends Schema.TaggedError<NoSuchRequest, { readonly brand: unique symbol }>(
  "@pakshi/cli/NoSuchRequest",
)("NoSuchRequest", { id: Schema.String }) {
  override get message() {
    return `The log has nothing with the ID ${this.id}. It keeps a line for seven days, and a new one takes up to a minute to arrive.`;
  }
}

const time = (at: number) => new Date(at).toISOString().slice(0, 19).replace("T", " ");

const describe = (line: LogLine) => {
  const { at, by, what, request, operation, module, kind, place, message, ended } = line;
  const first = [`${time(at)}  ${what}`, operation, ended].filter((part) => part !== null);
  const why = [kind, module && `in ${module}`, place && `at ${place}`]
    .filter((part) => part !== null)
    .join(", ");
  return [
    first.join(", "),
    ...(why ? [`  ${why}`] : []),
    ...(message === null ? [] : [`  ${message}`]),
    `  ${by === "site" ? "The site's own code" : "Pakshi"}${request === null ? "" : `, ID ${request}`}`,
  ].join("\n");
};

const describeAll = (lines: readonly LogLine[]) => lines.map(describe).join("\n\n");
const dataOf = (lines: readonly LogLine[]) =>
  lines.map(({ at, ...line }) => ({ ...line, at: new Date(at).toISOString() }));

export const failures = ({ id }: { readonly id: string | null }) =>
  withOwnSite(
    Effect.fnUntraced(function* ({ name }) {
      if (id !== null) {
        const lines = yield* readRequest(name, id);
        if (!lines.length) return yield* new NoSuchRequest({ id });
        return { text: describeAll(lines), data: { lines: dataOf(lines) } };
      }
      const lines = yield* readFailures(name, most);
      return {
        text: lines.length
          ? `${describeAll(lines)}\n\nThe times are in UTC. \`npx pakshi failures <id>\` shows everything about one of them.`
          : `Nothing failed on ${name} in the last seven days.`,
        data: { failures: dataOf(lines) },
      };
    }),
    "This command can't read the log of a project on Pakshi Cloud yet. It reads that of a site in its owner's Cloudflare account.",
  );
