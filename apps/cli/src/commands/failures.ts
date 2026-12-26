import { type LogLine, readFailures, readRequest } from "@repo/deploy";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { withSiteOrProject } from "../with-site.ts";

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

const describeTime = (hours: number) =>
  ({ 1: "the last hour", 24: "the last day" })[hours] ?? "the last seven days";
/** A page that fails for everybody hides what broke before it. */
const describeRest = ({ total, hours }: { readonly total: number; readonly hours: number }) =>
  `${total} things failed in ${describeTime(hours)}, and these are the newest. \`--limit ${total}\` shows all of them.`;

interface Asked {
  readonly id: string | null;
  readonly limit: number;
}

const showRequest = (id: string, lines: readonly LogLine[]) =>
  lines.length
    ? Effect.succeed({ text: describeAll(lines), data: { lines: dataOf(lines) } })
    : Effect.fail(new NoSuchRequest({ id }));

const showFailures = (
  name: string,
  { failures: lines, ...counted }: Effect.Success<ReturnType<typeof readFailures>>,
) => {
  const rest = counted.total > lines.length ? `${describeRest(counted)}\n` : "";
  return {
    text: lines.length
      ? `${describeAll(lines)}\n\n${rest}The times are in UTC. \`npx pakshi failures <id>\` shows everything about one of them.`
      : `Nothing failed on ${name} in the last seven days.`,
    data: { failures: dataOf(lines), ...counted },
  };
};

export const failures = ({ id, limit }: Asked) =>
  withSiteOrProject(
    Effect.fnUntraced(function* ({ name }) {
      return id === null
        ? showFailures(name, yield* readFailures(name, limit))
        : yield* showRequest(id, yield* readRequest(name, id));
    }),
    Effect.fnUntraced(function* ({ name, cloud, params }) {
      if (id === null)
        return showFailures(name, yield* cloud.project.failures({ params, query: { limit } }));
      const { lines } = yield* cloud.project.request({ params: { ...params, request: id } });
      return yield* showRequest(id, lines);
    }),
  );
