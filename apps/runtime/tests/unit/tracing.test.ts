import { guarded } from "@repo/module/host";
import { Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Tracer from "effect/Tracer";
import { expect, it } from "vitest";

it("tells a trace what kind of error it was, and no value and no exception", async () => {
  const told: unknown[] = [];
  const recording = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      told.push(options.name);
      const [attribute, end] = [span.attribute.bind(span), span.end.bind(span)];
      span.attribute = (key, value) => {
        told.push([key, value]);
        attribute(key, value);
      };
      span.end = (at, exit) => {
        told.push(exit._tag, JSON.stringify(exit));
        end(at, exit);
      };
      return span;
    },
  });
  const refusal = new Refusal({ code: "not_found", message: "There is no Asha Rao." });
  for (const why of [new TypeError("There is no Asha Rao."), refusal])
    await Effect.fail(why).pipe(
      Effect.withSpan("records.open", {
        attributes: { "http.route": "/pakshi/files/:id", "url.full": "https://a.example/?q=asha" },
      }),
      Effect.withSpan("Asha Rao"),
      Effect.provideService(Tracer.Tracer, guarded(recording)),
      Effect.runPromiseExit,
    );
  expect(told).toContainEqual(["http.route", "/pakshi/files/:id"]);
  expect(told).toContain("records.open");
  // The refusal has none, because Cloudflare counts a span with a kind as an error.
  expect(told.filter((one) => Array.isArray(one) && one[0] === "error.type")).toEqual([
    ["error.type", "TypeError"],
    ["error.type", "TypeError"],
  ]);
  // Cloudflare writes the exception of a span into the log, where a refusal would be a failure.
  expect(told).not.toContain("Failure");
  expect(JSON.stringify(told)).not.toMatch(/asha/iu);
});
