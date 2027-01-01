import { ensureWidget, retireWidget } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { jsonObject } from "./account/bucket.ts";
import { holding } from "./lease.ts";
import { Platform, type Project } from "./platform.ts";

const Widget = Schema.Struct({
  name: Schema.String,
  sitekey: Schema.String,
  secret: Schema.String,
  domains: Schema.Array(Schema.String),
});

export const widgetFile = "turnstile/widgets";
export const Widgets = Schema.Array(Widget);
const registry = jsonObject(widgetFile, Widgets);

/** The first widget covers project and preview subdomains. Keep custom domains in stable groups. */
export const reconcileWidgets = Effect.fn("reconcileWidgets")(function* (
  project: Project,
  add: readonly string[],
  remove?: string,
) {
  const { prefix, sitesDomain } = yield* Platform;
  const work = Effect.gen(function* () {
    const saved = yield* registry.read;
    if (!saved && remove) return;
    const groups = [...(saved ?? [])];
    const change = Effect.fnUntraced(function* (index: number, domains: readonly string[]) {
      const before = groups[index];
      if (!domains.length && before) {
        yield* retireWidget(before.name, before.sitekey);
        groups.splice(index, 1);
      } else {
        const name =
          before?.name ?? (index === 0 ? prefix + "-sites" : prefix + "-" + crypto.randomUUID());
        const widget = yield* ensureWidget({ name, sitekey: before?.sitekey ?? null, domains });
        groups[index] = {
          name,
          sitekey: widget.sitekey,
          secret: Redacted.value(widget.secret),
          domains,
        };
      }
      yield* registry.write(groups);
    });
    if (remove) {
      const index = groups.findIndex((group) => group.domains.includes(remove));
      const found = groups[index];
      if (found)
        yield* change(
          index,
          found.domains.filter((domain) => domain !== remove),
        );
      return;
    }
    yield* change(0, [sitesDomain]);
    const changed = new Set<number>();
    for (const host of add) {
      const current = groups.findIndex((group) => group.domains.includes(host));
      if (current >= 0) {
        if (!changed.has(current)) yield* change(current, groups[current]?.domains ?? []);
        changed.add(current);
        continue;
      }
      const free = groups.findIndex((group, index) => index > 0 && group.domains.length < 10);
      const index = free < 0 ? groups.length : free;
      yield* change(index, [...(groups[index]?.domains ?? []), host]);
      changed.add(index);
    }
  });
  yield* holding(project, work, { lease: "turnstile", contention: "wait" });
});
