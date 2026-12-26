import * as CloudflareTracer from "@effect/platform-cloudflare/CloudflareTracer";
import { guarded, logOnly, ShowsWholeErrors } from "@repo/module/host";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Tracer from "effect/Tracer";

/** A developer sees each error as it is, on their own computer. */
export const wholeErrors = Layer.succeed(ShowsWholeErrors, true);

/**
 * What a deployed Runtime tells about its work: one line for each request, job and failure, and spans
 * in the trace that Cloudflare makes, if the site has traces.
 */
export const online = Layer.mergeAll(
  logOnly,
  Layer.sync(Tracer.Tracer, () => guarded(CloudflareTracer.make())),
  // Cloudflare has a span for each request to another company, and none for the site's database.
  Layer.succeed(HttpClient.TracerDisabledWhen, () => true),
);
