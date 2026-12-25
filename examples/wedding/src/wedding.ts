export const timeZone = "Europe/London";
export const languages = ["en", "pl"] as const;
export type Language = (typeof languages)[number];

/** What a household can be invited to. A guest has an answer of the same name for each. */
export const parts = ["mehndi", "wedding", "walk"] as const;
export type Part = (typeof parts)[number];

export const ages = ["Adult", "Child", "Baby"] as const;

/** What an adult chooses from. */
export const mains = ["Lamb", "Trout", "Vegan"] as const;

export const barnHolds = 120;
export const seatsOnBus = 48;
export const seatsAtTable = 10;
