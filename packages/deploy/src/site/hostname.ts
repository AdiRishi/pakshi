import * as Schema from "effect/Schema";

export const Hostname = Schema.String.check(
  Schema.isPattern(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/u, {
    message: "Use a domain such as example.com or www.example.com, in lowercase",
  }),
);
