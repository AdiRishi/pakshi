import { once } from "node:events";
import { createServer, type IncomingMessage } from "node:http";
import { json } from "node:stream/consumers";

import type { ProjectGrant } from "@repo/cloud-contract";
import { BuildManifest, encodeBuild } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { openFolder, type OnFinish } from "./run-command.ts";

export const project = "/api/projects/school";
export const refused = () =>
  Response.json({ _tag: "Refused", reason: "No access." }, { status: 409 });

export async function offer(request: IncomingMessage) {
  const { manifest } = Schema.decodeUnknownSync(Schema.Struct({ manifest: BuildManifest }))(
    await json(request),
  );
  const { build } = await Effect.runPromise(encodeBuild(manifest));
  return { manifest, build };
}

export async function requestedBuild(request: IncomingMessage) {
  return Schema.decodeUnknownSync(Schema.Struct({ build: Schema.String }))(await json(request))
    .build;
}

export async function hostedSchool(
  onTestFinished: OnFinish,
  access: ProjectGrant["access"],
  answer: (request: IncomingMessage) => Promise<Response>,
) {
  const server = createServer((request, response) => {
    const reply = async () => {
      const result =
        request.headers.authorization === "Bearer approved" ? await answer(request) : refused();
      response.writeHead(result.status, [...result.headers].flat());
      response.end(await result.text());
    };
    reply().catch((error: Error) => response.destroy(error));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => server[Symbol.asyncDispose]());
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing console port");
  const folder = await openFolder(onTestFinished, { PATH: process.env.PATH });
  const origin = "http://127.0.0.1:" + address.port;
  await folder.write(
    ".config/pakshi/login.json",
    JSON.stringify({
      site: origin,
      token: "approved",
      grant: { project: "school", access },
    }),
  );
  await folder.write("pakshi.json", JSON.stringify({ origin, cloud: "school" }));
  await folder.write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  return folder;
}
