/**
 * Makes the archive of a newspaper that never existed, to try `pakshi import` with as many stories
 * as a real one has: node make-archive.ts <folder> <stories> <a folder with some JPEGs>
 *
 * Each story is in English and French, with a picture and an old address. A story is the same
 * whenever it is made again.
 */
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const [folder = "archive", count = "100", pictures = "."] = process.argv.slice(2);

type InBoth = readonly [en: string, fr: string];
const who: readonly InBoth[] = [
  ["The port authority", "L'autorité portuaire"],
  ["A teacher from Rose Hill", "Une enseignante de Rose-Hill"],
  ["The sugar planters", "Les planteurs de canne"],
  ["Two fishermen", "Deux pêcheurs"],
  ["The bus company", "La compagnie d'autobus"],
  ["The town council", "Le conseil municipal"],
  ["A young runner", "Une jeune coureuse"],
  ["The water board", "Le service des eaux"],
  ["The museum's director", "Le directeur du musée"],
  ["The nurses' union", "Le syndicat des infirmiers"],
  ["A baker", "Un boulanger"],
];
const did: readonly InBoth[] = [
  ["asked the ministry for a new roof", "a demandé un nouveau toit au ministère"],
  ["counted the damage of the storm", "a compté les dégâts de la tempête"],
  ["planted four hundred trees", "a planté quatre cents arbres"],
  ["refused the offer of the bank", "a refusé l'offre de la banque"],
  ["opened a second workshop", "a ouvert un deuxième atelier"],
  ["found an old map in a drawer", "a trouvé une vieille carte dans un tiroir"],
  ["promised lower prices", "a promis des prix plus bas"],
  ["won the race by a second", "a gagné la course d'une seconde"],
  ["repaired the bridge without help", "a réparé le pont sans aide"],
  ["spoke about the drought", "a parlé de la sécheresse"],
  ["sold the last boat", "a vendu le dernier bateau"],
  ["sang until midnight", "a chanté jusqu'à minuit"],
  ["read the report aloud", "a lu le rapport à voix haute"],
];
const where: readonly InBoth[] = [
  ["in Mahebourg", "à Mahébourg"],
  ["behind the market of Port Louis", "derrière le marché de Port-Louis"],
  ["on the road to Souillac", "sur la route de Souillac"],
  ["in the hills above Moka", "dans les hauteurs de Moka"],
  ["at the lagoon of Blue Bay", "au lagon de Blue Bay"],
  ["in a school in Curepipe", "dans une école de Curepipe"],
  ["on Rodrigues", "à Rodrigues"],
];
const why: readonly InBoth[] = [
  ["because the money ran out", "parce que l'argent manquait"],
  ["before the rain came back", "avant le retour de la pluie"],
  ["while hundreds of people watched", "devant des centaines de personnes"],
  ["after a meeting of three hours", "après une réunion de trois heures"],
  ["to the surprise of the neighbours", "à la surprise des voisins"],
];

const pick = <Item>(from: readonly Item[], number: number): Item => {
  const found = from[number % from.length];
  if (found === undefined) throw new Error("There is nothing to pick from.");
  return found;
};
const paragraphs = Array.from({ length: 5 }, (_, index) => index);
const sentences = Array.from({ length: 4 }, (_, index) => index);

function storyIn(language: 0 | 1, number: number) {
  const sentence = (place: number) => {
    const at = number * 7 + place * 31;
    const words = [pick(who, at), pick(did, at + place), pick(where, at + 3), pick(why, at + 5)];
    return `${words.map((both) => both[language]).join(" ")}, ${(at % 90) + 10} %.`;
  };
  const title = [
    pick(who, number),
    pick(did, Math.floor(number / who.length)),
    pick(where, Math.floor(number / (who.length * did.length))),
  ];
  return {
    // Some have the same title, as in a real archive, and Pakshi gives each an address of its own.
    title: title.map((both) => both[language]).join(" "),
    standfirst: sentence(97),
    body: paragraphs
      .map((one) => `<p>${sentences.map((two) => sentence(one * 4 + two)).join(" ")}</p>`)
      .join(""),
  };
}

const jpegs = await Promise.all(
  (await readdir(pictures, { recursive: true }))
    .filter((name) => name.endsWith(".jpg"))
    .toSorted()
    .map((name) => readFile(join(pictures, name))),
);
const stories = join(folder, "stories");
await mkdir(stories, { recursive: true });
for (let number = 1; number <= Number(count); number += 1) {
  const name = `story-${number}`;
  const day = new Date(Date.UTC(2000, 0, 1) + number * 43_200_000).toISOString().slice(0, 16);
  const story = {
    fields: { ...storyIn(0, number), photo: { file: `${name}.jpg`, alt: `Picture ${number}` } },
    publishedAt: day,
    oldAddresses: [`/${day.slice(0, 10).replaceAll("-", "/")}/${name}/`],
    translations: { fr: { fields: storyIn(1, number) } },
  };
  // What stands after the end of a JPEG doesn't show, and makes it another file.
  const picture = Buffer.concat([pick(jpegs, number), Buffer.from(name)]);
  await Promise.all([
    writeFile(join(stories, `${name}.json`), JSON.stringify(story)),
    writeFile(join(stories, `${name}.jpg`), picture),
  ]);
}
