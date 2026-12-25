import type { Texts } from "@repo/pages";

const en = {
  gone: "This is no longer sold.",
  soldOut: "This is sold out.",
  only: (count: number) => `Only ${count} left.`,
  unknown: "There is no such code.",
  notYet: (date: string) => `You can use this code from ${date} on.`,
  over: "This code has ended.",
  usedUp: "This code has been used up.",
  tooLittle: (amount: string) => `This code is for orders of ${amount} or more.`,
};

const fr: typeof en = {
  gone: "Cet article n'est plus en vente.",
  soldOut: "Cet article est épuisé.",
  only: (count) => `Il n'en reste que ${count}.`,
  unknown: "Ce code n'existe pas.",
  notYet: (date) => `Ce code est utilisable à partir du ${date}.`,
  over: "Ce code n'est plus valable.",
  usedUp: "Ce code a déjà été entièrement utilisé.",
  tooLittle: (amount) => `Ce code vaut pour les commandes de ${amount} ou plus.`,
};

export const cartWords: Texts<typeof en> = { en, fr };
