/** Where most visitors of a site can be, as `pakshi.json` and Pakshi Cloud write it down. */
export const placeNames = [
  "africa",
  "asia",
  "eastern-europe",
  "japan-and-korea",
  "middle-east",
  "north-america-east",
  "north-america-west",
  "oceania",
  "south-america",
  "western-europe",
] as const;
export type Place = (typeof placeNames)[number];

/**
 * Each place for a list, and as Cloudflare's hint for where to make a site's object. Only the first
 * request to an object counts, and nothing moves it later. Cloudflare has no objects in Africa, in
 * the Middle East or in South America, and then takes the nearest location that has some. Its hint for
 * all of Asia can lead to Tokyo, which is twice as far from India as Singapore.
 */
export const places = {
  africa: { title: "Africa", hint: "afr" },
  asia: { title: "Asia", hint: "apac-se" },
  "eastern-europe": { title: "Eastern Europe", hint: "eeur" },
  "japan-and-korea": { title: "Japan and Korea", hint: "apac-ne" },
  "middle-east": { title: "Middle East", hint: "me" },
  "north-america-east": { title: "Eastern North America", hint: "enam" },
  "north-america-west": { title: "Western North America", hint: "wnam" },
  oceania: { title: "Australia, New Zealand and the Pacific", hint: "oc" },
  "south-america": { title: "South America", hint: "sam" },
  "western-europe": { title: "Western Europe", hint: "weur" },
} as const satisfies {
  readonly [Name in Place]: { readonly title: string; readonly hint: string };
};

/** A place inside a sentence, after "in". */
export const nameOfPlace = (place: Place) =>
  place === "middle-east" ? "the Middle East" : places[place].title;

/** In hours from UTC, without summer time. */
function hoursAhead(timeZone: string) {
  const at = (month: number) => {
    const day = new Date(Date.UTC(2026, month, 1));
    const read = (zone: string) => new Date(day.toLocaleString("en-US", { timeZone: zone }));
    return (read(timeZone).getTime() - read("UTC").getTime()) / 3_600_000;
  };
  return Math.min(at(0), at(6));
}

const southAmerica =
  /^America\/(?:Argentina|Araguaina|Asuncion|Bahia|Belem|Boa_Vista|Bogota|Buenos_Aires|Campo_Grande|Caracas|Cayenne|Cuiaba|Fortaleza|Guayaquil|Guyana|La_Paz|Lima|Maceio|Manaus|Montevideo|Paramaribo|Porto_Velho|Punta_Arenas|Recife|Rio_Branco|Santarem|Santiago|Sao_Paulo)\b/u;

/** The place of a time zone such as "Asia/Kolkata", or `null` for one without a place, such as "UTC". */
export function placeOf(timeZone: string): Place | null {
  const hours = hoursAhead(timeZone);
  switch (timeZone.split("/")[0]) {
    case "Africa":
      return "africa";
    case "America":
      if (southAmerica.test(timeZone)) return "south-america";
      return hours <= -7 ? "north-america-west" : "north-america-east";
    case "Asia":
      if (hours < 4.5) return "middle-east";
      return hours < 9 ? "asia" : "japan-and-korea";
    case "Atlantic":
      return hours <= -3 ? "north-america-east" : "western-europe";
    case "Australia":
      return "oceania";
    case "Europe":
      return hours < 2 ? "western-europe" : "eastern-europe";
    case "Indian":
      return hours <= 4 ? "africa" : "asia";
    case "Pacific":
      return hours < -7 && hours > -11 ? "north-america-west" : "oceania";
    default:
      return null;
  }
}
