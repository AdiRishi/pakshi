import { notFound } from "@tanstack/react-router";
import { refused, type RecordOf } from "pakshi";

import { outcomes, type Van } from "../rules";
import { site } from "../site";
import { readStock, takeOldest, type Food } from "./stock";

type Referral = RecordOf<typeof site.system.data.referrals, { withPrivate: true }>;

const list = new Intl.ListFormat("en-GB");
const planned = ["To pack", "Packed", ...outcomes] as const;

/** Volunteers reach only what is planned for today, whatever ID they ask for. */
async function findToday(id: string) {
  const referral = await site.system.data.referrals.get({ id }, { withPrivate: true });
  if (referral?.day !== site.today() || !planned.some((status) => status === referral.status))
    throw notFound();
  return referral;
}

export async function listToday() {
  const parcels = await site.system.data.referrals.all({
    where: { day: site.today(), status: { in: [...planned] } },
    withPrivate: true,
  });
  return parcels
    .map(({ id, name, by, status, adults, children }) => ({
      id,
      name,
      by,
      status,
      people: adults + (children?.length ?? 0),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function listVan(van: Van) {
  const drops = await site.system.data.referrals.all({
    where: { day: site.today(), by: van, status: { in: [...planned] } },
    orderBy: { postcode: "asc" },
    withPrivate: true,
  });
  return drops.map(({ id, name, phone, address, postcode, note, status }) => ({
    id,
    name,
    phone,
    address,
    postcode,
    note,
    status,
  }));
}

/** Why a food isn't for this household, or `null` if it is. */
function findReasonAgainst(food: Food, { cannotEat, noCooker, noFridge }: Referral) {
  const allergen = food.contains?.find((one) => cannotEat?.includes(one));
  if (allergen) return `Contains ${allergen.toLowerCase()}`;
  if (noCooker && food.needs?.includes("Cooker")) return "They have no cooker";
  if (noFridge && food.needs?.includes("Fridge")) return "They have no fridge";
  return null;
}

export async function openParcel(id: string) {
  const referral = await findToday(id);
  const foods = await readStock();
  const { name, by, status, adults, children, cannotEat, noCooker, noFridge, note, items } =
    referral;
  const people = adults + (children?.length ?? 0);
  return {
    id,
    name,
    by,
    status,
    adults,
    ages: children.map(({ age }) => age),
    cannotEat: cannotEat ?? [],
    noCooker,
    noFridge,
    note,
    packed: items?.map(({ id, food, quantity }) => ({ id, food, quantity })) ?? [],
    foods: foods
      .filter(({ here }) => here > 0)
      // Volunteers walk along the shelves in this order.
      .sort((a, b) => a.shelf.localeCompare(b.shelf, "en", { numeric: true }))
      .map((food) => {
        const against = findReasonAgainst(food, referral);
        const usual = food.perParcel + food.perPerson * people;
        return {
          id: food.id,
          name: food.name,
          shelf: food.shelf,
          container: food.container,
          picture: food.picture,
          here: food.here,
          oldest: food.lots[0]?.useBy ?? null,
          against,
          suggested: against ? 0 : Math.min(usual, food.here),
        };
      }),
  };
}

interface Packing {
  id: string;
  contents: readonly { foodId: string; quantity: number }[];
  packedBy: string;
}

/** Takes the food out of the stock and marks the parcel as packed, or does neither. */
export async function packParcel(
  packing: Packing,
  refuse: (code: "condition" | "short" | "unsuitable", why?: string) => never,
): Promise<void> {
  const { id, contents, packedBy } = packing;
  const referral = await findToday(id);
  if (referral.status !== "To pack") refuse("condition");

  const stock = new Map((await readStock()).map((food) => [food.id, food]));
  const items: { lotId: string; food: string; quantity: number }[] = [];
  const short: string[] = [];
  for (const { foodId, quantity } of contents) {
    const food = stock.get(foodId);
    if (!food) return refuse("condition");
    stock.delete(foodId); // Each food can appear only once on the packing list.
    const { name, here, lots } = food;
    const reason = findReasonAgainst(food, referral);
    if (reason) refuse("unsuitable", `Remove ${name}. ${reason}. Check the box before saving.`);
    if (here < quantity) short.push(here ? `only ${here} of ${name}` : `no ${name}`);
    for (const taken of takeOldest(lots, quantity)) items.push({ ...taken, food: name });
  }
  if (short.length)
    refuse(
      "short",
      `Somebody else has just taken some. There is ${list.format(short)} left. Check your box, and press again.`,
    );

  try {
    await site.system.batch((data) => {
      data.referrals.update(referral, { status: "Packed", items, packedBy });
      for (const { lotId, quantity } of items)
        data.lots.update(lotId, { left: { add: -quantity } });
    });
  } catch (error) {
    // Somebody took from the same lot since we read it. Another lot may still have enough.
    if (refused(error, "out_of_range")) return packParcel(packing, refuse);
    throw error;
  }
}

/** Puts the food of a parcel back on the shelves. */
export async function unpack({
  id,
  items,
  version,
  status,
}: Pick<Referral, "id" | "items" | "version" | "status">) {
  await site.system.batch((data) => {
    data.referrals.update(
      id,
      {
        ...(status === "Packed" && { status: "To pack" }),
        items: [],
        packedBy: null,
      },
      { if: { version } },
    );
    for (const { lotId, quantity } of items ?? [])
      data.lots.update(lotId, { left: { add: quantity } });
  });
}

export async function unpackToday(id: string) {
  const referral = await findToday(id);
  if (referral.status === "Packed") await unpack(referral);
}

/** What happened to a packed parcel. "Packed" takes a wrong tap back. */
export async function setOutcome(id: string, status: (typeof outcomes)[number] | "Packed") {
  await findToday(id);
  await site.system.data.referrals.update(
    id,
    { status },
    { if: { status: { in: ["Packed", ...outcomes] } } },
  );
}
