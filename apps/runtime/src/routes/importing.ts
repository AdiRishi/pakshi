import { dataModule, importModule } from "@repo/data/runtime";
import { permissionsIn } from "@repo/definition";
import { DeploymentApi } from "@repo/definition/deployment-api";
import { filesModule, receivePart } from "@repo/files/runtime";
import { answering, dispatcherOf, messageReader } from "@repo/module/host";
import { asStaff, Call, type Refusal, type Staff } from "@repo/module/runtime";
import { ProductsFileCalls } from "@repo/shop/contract/staff";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { calling } from "../calling.ts";
import type { Services } from "../services.ts";

/** What staff see in Studio as the author of what was imported. */
const author: Staff = {
  id: "import",
  name: "Import",
  email: "",
  permissions: [],
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
};

/** The key of whoever deploys lets them in, so they may write everything. */
const asImport = <A, E, R>(files: readonly File[], work: Effect.Effect<A, E, R>) =>
  calling(
    { actor: "business", files },
    Effect.gen(function* () {
      const call = yield* Call;
      const permissions = [...permissionsIn(call.release.definition).keys()];
      return yield* Effect.provideService(work, Call, {
        ...call,
        ...asStaff({ ...author, permissions }),
      });
    }),
  );

const readMessage = messageReader(Schema.Struct({ call: Schema.String, input: Schema.Json }));
const { answer } = dispatcherOf<Services>(
  [ProductsFileCalls],
  [
    ...importModule.operations,
    ...filesModule.operations,
    // Products of a file come through the shop's own calls, and not as entries of an import.
    ...(dataModule.operations ?? []).filter(({ name }) => name === "content.publish"),
  ],
);

const refused = ({ message }: Refusal) =>
  Effect.succeed(HttpServerResponse.jsonUnsafe({ failed: message }, { status: 422 }));

const call = Effect.gen(function* () {
  const { message, files } = yield* readMessage;
  const { call, input } = message;
  return HttpServerResponse.jsonUnsafe(yield* asImport(files, answer(call, input)));
}).pipe(Effect.catchTag("Refusal", refused), Effect.orDie);

const uploadPart = asImport([], answering(receivePart)).pipe(
  Effect.map((answered) => HttpServerResponse.jsonUnsafe(answered)),
  Effect.catchTag("Refusal", refused),
  Effect.orDie,
);

/** For `pakshi import`. `staff-client` reads the answers, as it does for Studio. */
export const importCalls = HttpApiBuilder.group(DeploymentApi, "importing", (calls) =>
  calls.handle("call", () => call).handle("uploadPart", () => uploadPart),
);
