import {
  createWidget,
  deleteWidget,
  getWidget,
  listWidgets,
  updateWidget,
} from "@distilled.cloud/cloudflare/turnstile";
import type { SiteDefinition } from "@repo/definition";
import { ownFolder } from "@repo/definition/hosting";
import { protectedOperations } from "@repo/definition/wire";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, orNull } from "./client.ts";
import { CloudflareError } from "./errors.ts";
import { provision, removeResource } from "./provision.ts";
import { leaveFile, listFileKeys } from "./storage.ts";
import type { NewBinding } from "./workers.ts";

const permission = "Turnstile: Edit";
const Widget = Schema.Struct({
  sitekey: Schema.NonEmptyString,
  secret: Schema.Redacted(Schema.NonEmptyString),
  domains: Schema.Array(Schema.String),
  mode: Schema.String,
  clearanceLevel: Schema.String,
  name: Schema.String,
  modifiedOn: Schema.String,
});
export type Widget = typeof Widget.Type;
const capacity = (detail: string) =>
  new CloudflareError({
    doing: "prepare Turnstile",
    status: 409,
    codes: [],
    detail,
  });

export const needsWidget = (site: SiteDefinition) =>
  site.turnstile || protectedOperations(site).length > 0;

export function widgetPlan(site: SiteDefinition, hosts: readonly string[]) {
  if (!needsWidget(site)) return [];
  const operations = protectedOperations(site);
  if (!operations.length) operations.push("protected routes");
  return [
    `Require Turnstile for ${operations.join(", ")} on ${hosts.join(", ")}. Visitors need JavaScript.`,
  ];
}

const checkSpace = Effect.fnUntraced(function* (accountId: string) {
  const used = yield* call({
    doing: "count Turnstile widgets",
    permission,
    operation: Effect.map(
      listWidgets({ accountId, perPage: 20 }),
      (page) => page.resultInfo?.totalCount ?? page.result.length,
    ),
    answer: Schema.Int,
  });
  if (used >= 20)
    return yield* capacity(
      "The account already has 20 widgets. Free a widget before activating this domain.",
    );
});

// A confirmed create can outlive the process uploading the first Runtime with its sitekey.
const widgetsFolder = ownFolder + "turnstile/";
export const savedWidgetKeys = (bucket: string) =>
  Effect.map(listFileKeys(bucket, widgetsFolder), (files) =>
    files.map((file) => file.slice(widgetsFolder.length)),
  );

interface Desired {
  readonly bucket?: string;
  readonly name: string;
  readonly domains: readonly string[];
  readonly sitekey: string | null;
}

// The stock provider adopts by name on a cold read. Widget names aren't unique.
type Managed = Resource<"Pakshi.Turnstile", Desired, Widget>;
const Managed = Resource<Managed>("Pakshi.Turnstile");

export const readWidget = Effect.fnUntraced(function* (sitekey: string) {
  const { id: accountId } = yield* Account;
  return yield* orNull(
    call({
      doing: "read the Turnstile widget",
      permission,
      operation: getWidget({ accountId, sitekey }),
      answer: Widget,
    }),
  );
});

const removeWidget = (accountId: string, sitekey: string) =>
  orNull(
    call({
      doing: "remove the Turnstile widget",
      permission,
      operation: deleteWidget({ accountId, sitekey }),
      answer: Schema.Unknown,
    }),
  );

const provider = Provider.succeed(Managed, {
  read: Effect.fnUntraced(function* ({ olds }) {
    let widget = olds.sitekey ? yield* readWidget(olds.sitekey) : null;
    if (!widget && olds.bucket) {
      for (const key of yield* savedWidgetKeys(olds.bucket)) {
        widget = yield* readWidget(key);
        if (widget) break;
      }
    }
    if (widget && widget.name !== olds.name)
      return yield* capacity("The stored widget has changed owners. Check its sitekey and name.");
    return widget ?? undefined;
  }),
  reconcile: Effect.fnUntraced(function* ({ news }) {
    const { id: accountId } = yield* Account;
    yield* checkSpace(accountId);
    const widget = yield* call({
      doing: "create the Turnstile widget",
      permission,
      once: true,
      operation: createWidget({
        accountId,
        name: news.name,
        domains: [...news.domains],
        mode: "managed",
        clearanceLevel: "no_clearance",
      }),
      answer: Widget,
    });
    if (news.bucket)
      yield* leaveFile(news.bucket, widgetsFolder + widget.sitekey).pipe(
        Effect.tapError(() => removeWidget(accountId, widget.sitekey)),
      );
    return widget;
  }),
  delete: Effect.fnUntraced(function* ({ output }) {
    const { id: accountId } = yield* Account;
    yield* removeWidget(accountId, output.sitekey);
  }),
});

export const checkWidgetDomains = (domains: readonly string[]) =>
  domains.length > 10
    ? Effect.fail(
        capacity(
          "One widget supports ten hostnames. Remove a domain or free space before activating this one.",
        ),
      )
    : Effect.void;

export const ensureWidget = Effect.fn("ensureWidget")(function* (desired: Desired) {
  const domains = [...new Set(desired.domains)].sort();
  yield* checkWidgetDomains(domains);
  const widget = yield* provision({
    doing: "prepare Turnstile",
    resource: Managed("Widget", desired),
    provider,
  });
  if (
    widget.mode === "managed" &&
    widget.clearanceLevel === "no_clearance" &&
    domains.length === widget.domains.length &&
    domains.every((host) => widget.domains.includes(host))
  )
    return widget;
  const { id: accountId } = yield* Account;
  return yield* call({
    doing: "update the Turnstile widget",
    permission,
    operation: updateWidget({
      accountId,
      sitekey: widget.sitekey,
      name: desired.name,
      domains,
      mode: "managed",
      clearanceLevel: "no_clearance",
    }),
    answer: Widget,
  });
});

export const retireWidget = (name: string, sitekey: string) =>
  removeResource({
    doing: "remove the Turnstile widget",
    resource: Managed("Widget", { name, sitekey, domains: [] }),
    provider,
  });

export const widgetBindings = (widget: Widget): readonly NewBinding[] => [
  { type: "plain_text", name: "PAKSHI_WIDGET", text: widget.sitekey },
  { type: "plain_text", name: "PAKSHI_WIDGET_HOSTS", text: widget.domains.toSorted().join(",") },
  { type: "plain_text", name: "PAKSHI_WIDGET_VERSION", text: widget.modifiedOn },
  { type: "secret_text", name: "PAKSHI_WIDGET_SECRET", text: widget.secret },
];
