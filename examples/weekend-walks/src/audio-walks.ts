import type { Locale } from "./locale.ts";
import type { OfferId } from "./offers.ts";

interface AudioStop {
  id: string;
  title: Record<Locale, string>;
  /** What to listen for. It has to match the recording. */
  prompt: Record<Locale, string>;
}

interface AudioWalk {
  title: Record<Locale, string>;
  intro: Record<Locale, string>;
  /** Sells this walk on its own. The library pass includes every walk. */
  offer: OfferId | null;
  stops: readonly AudioStop[];
}

export const walkIds = ["harbour-loop", "salt-marsh"] as const;
export type WalkId = (typeof walkIds)[number];

/** Each recording's address uses the stop's position, so keep the order when you edit a walk. */
export const audioWalks: Record<WalkId, AudioWalk> = {
  "harbour-loop": {
    title: { en: "Harbour Loop", fr: "Boucle du port" },
    intro: {
      en: "Three short recordings from the old mail route. Play each one where it was made, or listen from home.",
      fr: "Trois courts enregistrements sur l'ancien trajet du courrier. Écoutez-les sur place ou depuis chez vous.",
    },
    offer: "harbour-audio",
    stops: [
      {
        id: "ferry-steps",
        title: { en: "Ferry steps", fr: "Escalier du bac" },
        prompt: {
          en: "Count the beat of the water on the steps. Between the waves, listen for it bubbling back out of the stone.",
          fr: "Suivez le rythme de l'eau sur les marches. Entre deux vagues, écoutez-la ressortir de la pierre en bouillonnant.",
        },
      },
      {
        id: "old-ferry-landing",
        title: { en: "Old ferry landing", fr: "Ancien débarcadère" },
        prompt: {
          en: "The creaking is the landing's old timber. When the bell chimes, wait and hear how long it hangs in the air.",
          fr: "Ce sont les vieilles poutres du débarcadère qui grincent. Quand la cloche sonne, attendez que le son s'éteigne.",
        },
      },
      {
        id: "fish-market",
        title: { en: "Fish market", fr: "Marché aux poissons" },
        prompt: {
          en: "The market is quiet. Pick out the knock of the crates, then a brief rattle of ice.",
          fr: "Le marché est calme. Repérez le choc des caisses, puis la glace qui s'entrechoque un instant.",
        },
      },
    ],
  },
  "salt-marsh": {
    title: { en: "Salt Marsh", fr: "Marais salant" },
    intro: {
      en: "Two short recordings from the reserve. Stand still for these. The marsh is quieter than it looks.",
      fr: "Deux courts enregistrements dans la réserve. Restez immobile pour les écouter. Le marais est plus discret qu'il n'y paraît.",
    },
    offer: null,
    stops: [
      {
        id: "north-hide",
        title: { en: "North hide", fr: "Observatoire nord" },
        prompt: {
          en: "Start with the soft wind in the reeds. Then listen higher up, for faint insects that drift in and out of earshot.",
          fr: "Commencez par le vent léger dans les roseaux. Écoutez ensuite les insectes, plus aigus, qui vont et viennent au loin.",
        },
      },
      {
        id: "tide-pool",
        title: { en: "Tide pool", fr: "Bassin de marée" },
        prompt: {
          en: "Each bird call is a clear whistle on two notes. Listen for it carrying across the open water, over a light wind.",
          fr: "Chaque oiseau lance un sifflement clair sur deux notes. Écoutez-le traverser l'eau, porté par un vent léger.",
        },
      },
    ],
  },
};

export function isWalkId(value: string): value is WalkId {
  return walkIds.some((id) => id === value);
}

export function recordingAddress(locale: Locale, walk: WalkId, index: number) {
  return `/api/audio/${locale}/${walk}/${index + 1}`;
}
