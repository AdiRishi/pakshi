import { ImportCalls } from "@repo/data/contract/importing";
import { FileStaffCalls } from "@repo/files/contract";
import { receivePart, uploadPath } from "@repo/files/runtime";
import type { Refusal, Staff } from "@repo/runtime";
import { answering, dispatcherOf, messageReader } from "@repo/runtime/host";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { calling } from "../calling.ts";
import { onlyDeployer } from "./only-deployer.ts";

/** What staff see in Studio as the author of what was imported. */
const staff: Staff = {
  id: "import",
  name: "Import",
  email: "",
  areas: ["content"],
  language: "en",
};

const readMessage = messageReader(Schema.Struct({ call: Schema.String, input: Schema.Json }));
const { answer } = dispatcherOf([ImportCalls, FileStaffCalls]);

const refused = ({ message }: Refusal) =>
  Effect.succeed(HttpServerResponse.jsonUnsafe({ failed: message }, { status: 422 }));

/** For `pakshi import`, which brings content and its files from another website. */
export const importRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/deploy/staff/call",
    onlyDeployer(
      Effect.gen(function* () {
        const { message, files } = yield* readMessage;
        const { call, input } = message;
        return HttpServerResponse.jsonUnsafe(yield* calling({ staff, files }, answer(call, input)));
      }).pipe(Effect.catchTag("Refusal", refused)),
      "import",
    ),
  ),
  HttpRouter.add(
    "PUT",
    `/deploy${uploadPath}`,
    onlyDeployer(
      calling({ staff }, answering(receivePart)).pipe(
        Effect.map((answer) => HttpServerResponse.jsonUnsafe(answer)),
        Effect.catchTag("Refusal", refused),
      ),
      "import",
    ),
  ),
);
