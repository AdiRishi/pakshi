import { content, defineSite, field, records, type TranscriptValue } from "pakshi";
import { expectTypeOf } from "vitest";

const recording = { audio: field.file(), words: field.transcript({ from: "audio" }) };
const fields = {
  ...recording,
  captions: field.transcript(),
  clips: field.list({ fields: recording }),
};
const site = defineSite({
  name: "Radio",
  timeZone: "Europe/London",
  languages: ["en"],
  data: {
    talks: content({ fields }),
    reviews: records({ fields: { productId: field.reference({ to: "shop/products" }) } }),
  },
  email: { from: "shop@radio.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"], fields: recording },
});

const { talks, reviews } = site.system.data;
const key = { id: "morning" };
const talk = await talks.get(key);
if (talk) {
  expectTypeOf(talk.words).toEqualTypeOf<TranscriptValue | null>();
  expectTypeOf(talk.captions).toEqualTypeOf<TranscriptValue>();
}
const selected = await talks.get(key, { select: { words: true } });
expectTypeOf(selected).toEqualTypeOf<{
  readonly id: string;
  readonly words: TranscriptValue | null;
} | null>();
// @ts-expect-error Only a full read can select the transcript.
await talks.list({ limit: 1, select: { words: true } });
const page = await talks.list({ limit: 1, select: { clips: true } });
for (const item of page.items) {
  for (const clip of item.clips) expectTypeOf(clip.words).toEqualTypeOf<TranscriptValue | null>();
}
const draft = await talks.drafts.get(key);
if (draft) expectTypeOf(draft.captions).toEqualTypeOf<TranscriptValue | null>();
const drafts = await talks.drafts.list({ limit: 1 });
expectTypeOf(drafts.items).items.not.toHaveProperty("words");
expectTypeOf(await talks.drafts.all()).items.not.toHaveProperty("captions");

const { products } = site.shop;
const product = await products.get(key);
if (product) expectTypeOf(product.words).toEqualTypeOf<TranscriptValue | null>();
expectTypeOf((await products.list({ limit: 1 })).items).items.not.toHaveProperty("words");
expectTypeOf(await products.all()).items.not.toHaveProperty("words");
const review = await reviews.get(key, { include: { product: true } });
if (review?.product) expectTypeOf(review.product).not.toHaveProperty("words");
