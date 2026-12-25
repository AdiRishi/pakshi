import { Call, staffRefusal } from "@repo/runtime";
import * as Effect from "effect/Effect";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";

import type { FileStaffCalls } from "../../contract/index.ts";
import { Files } from "../../files.ts";
import { mostInOneGo } from "../../sizes.ts";
import { noUpload } from "./find.ts";
import { mostFor, mostMb } from "./parts.ts";

type WholeInput = Rpc.Payload<Rpc.ExtractTag<RpcGroup.Rpcs<typeof FileStaffCalls>, "files.upload">>;

/** Saves a small file that came with the call. */
export const uploadWhole = Effect.fn("files.uploadWhole")(function* ({
  accepts: { image, types, maxMb },
}: WholeInput) {
  const files = yield* Files;
  const [file] = (yield* Call).files;
  if (!file || file.size > mostInOneGo)
    return yield* staffRefusal("invalid", {
      en: "This file is too large to come in one go.",
      fr: "Ce fichier est trop lourd pour arriver en une fois.",
    });
  const id = yield* files.save(file, {
    image,
    ...(types && { types }),
    maxMb: mostFor({ image, maxMb: maxMb ?? mostMb }),
  });
  const saved = (yield* files.describe([id], { private: true })).get(id);
  return saved ?? (yield* noUpload());
});
