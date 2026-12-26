import type { RecordOf } from "pakshi";

import { site } from "./site";

type Review = RecordOf<typeof site.data.reviews>;

/** What everybody reads below a product. Nobody learns there whose a review is. */
export async function readReviews(productId: string) {
  const { items } = await site.data.reviews.list({
    where: { productId, stars: { gte: 3 } },
    orderBy: { createdAt: "desc" },
    include: { account: true },
    limit: 20,
  });
  const { sum = 0, count = 0 } =
    (await site.data.reviews.sum("stars", { by: ["productId"], where: { productId } }))[0] ?? {};
  const owner: string | null | undefined = items[0]?.accountId;
  return {
    average: count ? sum / count : null,
    owner,
    lines: items.map(({ account, words }) => `${account?.name ?? "Somebody"}: ${words}`),
  };
}
export const starsOf = ({ stars }: Review) => "★".repeat(stars);

/** The visitor's own, with what staff think of it. */
export async function readMine(productId: string) {
  const mine = await site.data.reviews.latest.get({ productId }, { withPrivate: true });
  if (mine?.opened) mine.email.trim();
  if (mine?.moderation.state === "sent_back") return mine.moderation.note;
  return mine?.moderation.isOnline ? "Online" : "Staff read it first";
}

export async function saveReview(productId: string, stars: number, words: string) {
  const saved = await site.data.reviews.upsert(
    { productId },
    { stars, words, email: "asha@example.com" },
  );
  return saved.moderation.state === "waiting";
}

/** The page "Your reviews", with a link to what each one is about. */
export async function listMine() {
  const { items } = await site.data.reviews.latest.list({ limit: 20, include: { product: true } });
  return items.map(({ words, product }) => ({
    words,
    title: product?.title ?? "Something that we no longer sell",
    href: product?.url,
    care: product?.care,
    isInStock: product?.variants.some(({ inStock }) => inStock) ?? false,
  }));
}

export const readWaiting = () =>
  site.system.data.reviews.latest.all({
    where: { moderation: "waiting" },
    include: { account: true },
  });
