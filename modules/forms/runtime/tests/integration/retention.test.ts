import type { FormDefinition } from "@repo/forms-contract";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { open, sendPhoto, storedFiles } from "../site.ts";

const definition: FormDefinition = {
  controls: ["file"],
  required: {},
  initialQuestions: [
    { id: "photo", label: "Photo", control: "file", accept: ["image/png"], maxBytes: 100 },
  ],
};
const definitions = { trip: definition, other: definition };
const empty = { revision: 1, answers: {} };

it("erases requests and their files once they pass their form's period, and no others", async () => {
  const site = await open({ definitions });
  await sendPhoto(site, "trip", "old.png");
  const other = await sendPhoto(site, "other", "kept.png");
  await env.DB.prepare(
    "UPDATE forms_submissions SET submitted_at = submitted_at - 90 * 86400000",
  ).run();
  const recent = await site.accept("trip", { ...empty, idempotencyKey: "recent" });
  const kept = async () =>
    (await site.staff("inbox", { status: "all" })).items.map(({ receipt }) => receipt).sort();

  await site.passTime();
  expect(await kept()).toHaveLength(3);
  await site.staff("setRetention", { form: "trip", days: 90, previous: null });
  await site.passTime();
  expect(await kept()).toEqual([other, recent].sort());
  expect(await storedFiles()).toHaveLength(1);
  expect((await site.download("attachment", { receipt: other, question: "photo" })).status).toBe(
    200,
  );
});

it("deletes a file right after its request, and tries again if the bucket is down", async () => {
  let outages = 1;
  const site = await open(
    { definitions },
    {
      files: {
        createMultipartUpload: env.FILES.createMultipartUpload.bind(env.FILES),
        resumeMultipartUpload: env.FILES.resumeMultipartUpload.bind(env.FILES),
        put: env.FILES.put.bind(env.FILES),
        get: env.FILES.get.bind(env.FILES),
        async delete(keys: string | string[]) {
          if (outages-- > 0) throw new Error("The bucket is down.");
          await env.FILES.delete(keys);
        },
      },
    },
  );
  const receipt = await sendPhoto(site, "trip", "passport.png");
  await site.staff("delete", { receipt });
  expect((await site.download("attachment", { receipt, question: "photo" })).status).toBe(404);
  expect(await storedFiles()).toHaveLength(1);
  await site.deliver();
  expect(await storedFiles()).toEqual([]);
});
