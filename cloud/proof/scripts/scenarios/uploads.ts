import { createHash } from "node:crypto";

import { bucketKeys } from "../account.ts";
import { online, type Tools } from "./scenario.ts";

/** Sends to a signed address what it wasn't signed for. */
export async function uploadWrongly({ editions, runtimes, open, say }: Tools) {
  const project = open("site");
  const { manifest, files } = editions.one;
  const offer = await project.cloud.offerBuild(
    project.project,
    JSON.parse(JSON.stringify(manifest)),
  );
  if (offer.status !== "done") throw new Error(offer.reason);
  const [missing] = offer.missing;
  if (!missing) throw new Error("Nothing is missing.");
  const { hash, url, headers } = missing;
  const right = new Uint8Array(files.get(hash) ?? []);
  const send = async (bytes: Uint8Array<ArrayBuffer>, changed = headers) => {
    const answer = await project.passOn(url, {
      method: "PUT",
      headers: changed,
      body: new Blob([bytes]),
    });
    return [answer.status, (await answer.text()).slice(0, 200)];
  };
  const wrong = right.map((byte, index) => (index ? byte : byte ^ 1));
  say(
    bucketKeys
      ? "R2's S3 API answers"
      : "NOT PROVEN: there are no keys for R2's S3 API, so a Worker answers, which checks no signature",
  );
  say("Other bytes of the same size", await send(wrong));
  const itsOwnHash = createHash("sha256").update(wrong).digest("base64");
  if (bucketKeys) {
    say(
      "Other bytes with their own hash",
      await send(wrong, { "x-amz-checksum-sha256": itsOwnHash }),
    );
    say("One byte too much", await send(new Uint8Array([...right, 1])));
  }
  say("The right bytes", await send(right));
  project.want(online(await project.upload(editions.one), runtimes.first));
  say("The site that has them", await project.measure(), (await project.open()).status);
}
