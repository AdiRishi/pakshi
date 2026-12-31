import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { refuseProjectName } from "./project-name.ts";

export const ConsoleOrigin = Schema.String.check(
  Schema.makeFilter((address) => {
    const url = URL.parse(address);
    return (
      (url?.origin === address &&
        (url.protocol === "https:" ||
          (url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)))) ||
      "Use the HTTPS origin of your Pakshi Cloud console without a path, such as https://console.example"
    );
  }),
);

export const ProjectName = Schema.String.check(
  Schema.makeFilter((name) => refuseProjectName(name) ?? true),
);
export const OnCloud = Schema.Struct({
  origin: ConsoleOrigin,
  cloud: ProjectName,
  account: Schema.optionalKey(Schema.Never),
  name: Schema.optionalKey(Schema.Never),
  ownTool: Schema.optionalKey(Schema.Never),
  // Otherwise nobody would hear that the site can't call it.
  services: Schema.optionalKey(
    Schema.Never.annotate({
      message:
        "A site on Pakshi Cloud can't be bound to other Workers, because its account isn't yours. Call the other Worker at its address, with a secret that both know",
    }),
  ),
});

const readDestination = Schema.decodeOption(Schema.fromJsonString(OnCloud));

export function matchesDestination(
  text: string,
  { site, name }: { readonly site: string; readonly name: string },
) {
  const target = Option.getOrNull(readDestination(text));
  return target?.origin === site && target.cloud === name;
}
