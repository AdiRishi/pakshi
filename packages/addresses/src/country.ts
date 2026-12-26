/** What Pakshi keeps of Google's data for one country. */
export interface Country {
  /**
   * How the post writes an address, with `%N` for the name, `%A` for the street, `%D` for a part of a
   * town, `%C` for the town, `%S` for the region and `%Z` for the postcode.
   */
  readonly format: string;
  /** The same for an address in Latin letters, where people have others. */
  readonly latin?: string;
  /** The letters of what can't be left out. */
  readonly needs: string;
  /** Of the names here, if it isn't English. */
  readonly language?: string;
  /** A regular expression for all of it, and an example. */
  readonly postcode?: readonly [pattern: string, example: string];
  /** What the street line asks for, if that isn't only a street. */
  readonly street?: "townland";
  /** What the second line asks for, if it isn't a flat as in Britain. Without `area`. */
  readonly flat?: "apartment" | "area";
  /** Couriers phone the buyer there before they come. */
  readonly phone?: "needed";
  /** What people call a town, if it isn't a city. `only` is a city and never a town. */
  readonly city?: "city" | "district" | "only" | "post_town" | "suburb";
  /** A part of a town, if addresses there have one. */
  readonly area?: "district" | "neighborhood" | "suburb" | "village_township" | undefined;
  /** A part of the country, if it isn't a province. */
  readonly region?:
    | "area"
    | "county"
    | "department"
    | "district"
    | "do_si"
    | "emirate"
    | "island"
    | "oblast"
    | "parish"
    | "prefecture"
    | "province"
    | "state";
  readonly zip?: "eircode" | "pin" | "postal" | "zip";
  readonly regions?: Regions;
}

/** All of them in columns, joined by "~". */
interface Regions {
  /** Those of ISO 3166-2 without the country, such as "MH", or a name where it has none. */
  readonly codes: string;
  /** What the post writes, where that isn't the code. */
  readonly keys?: string;
  readonly names?: string | undefined;
  readonly latin?: string;
  /** How their postcodes begin, as regular expressions. */
  readonly postcodes?: string;
  /** Their names in other languages of the country. */
  readonly translated?: { readonly [language: string]: string };
}
