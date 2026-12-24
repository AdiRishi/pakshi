import { readFile } from "node:fs/promises";

import { createStaffClient } from "@pakshi/staff";
import type { DataOf } from "pakshi";

import type config from "../pakshi.config.ts";
import { walkIds } from "../src/audio-walks.ts";
import type { leaders } from "../src/collections/leaders.ts";
import type { walks } from "../src/collections/walks.ts";
import { addDays, dayKey, weekdayOf } from "../src/dates.ts";

type Leader = DataOf<typeof leaders.fields>;
type Walk = DataOf<typeof walks.fields>;
type Route = Pick<Walk, "title" | "meetingPoint" | "summary" | "body">;

interface Publish {
  (collection: "leaders", english: Leader, french: Pick<Leader, "bio">): Promise<string>;
  (
    collection: "walks",
    english: Route & {
      slug: string;
      startsAt: string;
      distanceKm: number;
      leader: string;
    },
    french: Route,
  ): Promise<string>;
}

function directions(text: string) {
  return { type: "directions", data: { text } } as const;
}

function stop(title: string, note: string) {
  return { type: "stop", data: { title, note } } as const;
}

interface Staff {
  url: string;
  authorization: string;
}

const stops = { "harbour-loop": 3, "salt-marsh": 2 } as const;

/** Uploads the recordings as staff would do it in Studio, under **Files** and **Recordings**. */
async function addRecordings({ url, authorization }: Staff) {
  const staff = createStaffClient<typeof config>(new URL(url), { authorization });
  for (const walk of walkIds)
    for (let stop = 1; stop <= stops[walk]; stop++) {
      const name = `${walk}-${stop}.mp3`;
      const sound = await readFile(new URL("recordings/" + name, import.meta.url));
      const file = new File([sound], name, { type: "audio/mpeg" });
      const saved = await staff.upload(file, { folder: "Audio walks", private: true }).send();
      if (saved.status === "refused") throw new Error(`${name} was refused: ${saved.reason}`);
      const values = { walk, stop, track: saved.file.id };
      await staff.page("data", "recordings")("create", { key: name, values });
    }
}

export async function seed({
  publish,
  site,
  staff,
}: {
  publish: Publish;
  site: string;
  staff: Staff;
}) {
  await addRecordings(staff);
  const sam = await publish(
    "leaders",
    {
      name: "Sam Bell",
      bio: "Sam grew up above the chandlery. Ask him how the pilots took the mail out to ships in the bay.",
    },
    {
      bio: "Sam a grandi au-dessus du magasin d’accastillage. Demandez-lui comment les pilotes apportaient le courrier aux navires dans la baie.",
    },
  );
  const ines = await publish(
    "leaders",
    {
      name: "Inès Martin",
      bio: "Inès counts wading birds for the local reserve. She carries a spare pair of binoculars on every walk.",
    },
    {
      bio: "Inès recense les oiseaux de rivage pour la réserve locale. Elle emporte toujours une deuxième paire de jumelles.",
    },
  );

  const today = dayKey(new Date());
  const saturday = addDays(today, (5 - weekdayOf(today) + 7) % 7 || 7);
  await publish(
    "walks",
    {
      slug: "harbour-loop",
      startsAt: `${saturday}T09:30:00.000Z`,
      distanceKm: 4.5,
      leader: sam,
      title: "Harbour Loop",
      meetingPoint: "Ferry steps",
      summary:
        "Follow the old mail route past the boatyards and back through the fish market. Allow 90 minutes on level paths.",
      body: [
        directions("Follow the east wall past the blue net sheds. Turn left at the brass bell."),
        stop("Old ferry landing", "Look for the high-water mark cut into the third step."),
        stop("Fish market", "The café under the clock serves tea until noon."),
      ],
    },
    {
      title: "Boucle du port",
      meetingPoint: "Escalier du bac",
      summary:
        "Suivez l’ancien trajet du courrier le long des chantiers navals et revenez par le marché aux poissons. Comptez 1 h 30 sur terrain plat.",
      body: [
        directions(
          "Longez la digue est et passez devant les cabanes bleues. Tournez à gauche à la cloche en laiton.",
        ),
        stop(
          "Ancien débarcadère",
          "Cherchez la marque de la marée haute gravée sur la troisième marche.",
        ),
        stop("Marché aux poissons", "Le café sous l’horloge sert du thé jusqu’à midi."),
      ],
    },
  );

  await publish(
    "walks",
    {
      slug: "salt-marsh",
      startsAt: `${addDays(saturday, 1)}T08:00:00.000Z`,
      distanceKm: 3,
      leader: ines,
      title: "Birds of the salt marsh",
      meetingPoint: "North hide, reserve entrance",
      summary:
        "Spend a quiet morning watching the mudflats. Bring binoculars if you have them. We have a spare pair to share.",
      body: [
        directions("Take the boardwalk through the reeds and pause at the first bend."),
        stop("Tide pool", "Watch for redshanks probing the shallows with their long bills."),
      ],
    },
    {
      title: "Oiseaux du marais salant",
      meetingPoint: "Observatoire nord, entrée de la réserve",
      summary:
        "Passez une matinée au calme à observer les vasières. Apportez vos jumelles si vous en avez. Nous en aurons une paire à prêter.",
      body: [
        directions("Suivez la passerelle à travers les roseaux et arrêtez-vous au premier virage."),
        stop(
          "Bassin de marée",
          "Guettez les chevaliers gambettes qui fouillent l’eau peu profonde de leur long bec.",
        ),
      ],
    },
  );

  await publish(
    "walks",
    {
      slug: "lighthouse-ridge",
      startsAt: `${addDays(saturday, 7)}T10:00:00.000Z`,
      distanceKm: 8.2,
      leader: sam,
      title: "Lighthouse Ridge",
      meetingPoint: "Clock tower",
      summary:
        "Climb the signal steps for a view across both bays. Pack lunch for a stop at the lighthouse keeper’s cottage.",
      body: [
        directions("Cross the square and climb the 84 stone steps beside the old post office."),
        stop(
          "Signal station",
          "The white posts on the headland once guided boats through the channel.",
        ),
        stop("Keeper’s cottage", "We stop here for lunch before taking the inland path home."),
      ],
    },
    {
      title: "Crête du phare",
      meetingPoint: "Tour de l’horloge",
      summary:
        "Montez les marches du sémaphore pour admirer les deux baies. Prévoyez un pique-nique à la maison du gardien du phare.",
      body: [
        directions(
          "Traversez la place et montez les 84 marches de pierre à côté de l’ancienne poste.",
        ),
        stop(
          "Sémaphore",
          "Les poteaux blancs sur le cap guidaient autrefois les bateaux dans le chenal.",
        ),
        stop("Maison du gardien", "Nous déjeunons ici avant de rentrer par le sentier des terres."),
      ],
    },
  );

  await publish(
    "walks",
    {
      slug: "mill-stream",
      startsAt: `${addDays(saturday, 14)}T13:00:00.000Z`,
      distanceKm: 5.6,
      leader: ines,
      title: "Along the mill stream",
      meetingPoint: "Stone bridge by the mill",
      summary:
        "Trace the mill stream through the orchards and look for kingfishers on the way back. Bring boots after rain.",
      body: [
        directions("Keep the stream on your right until the path reaches a pair of wooden gates."),
        stop("Old sluice", "The low willow branches here make good fishing perches."),
      ],
    },
    {
      title: "Le long du bief",
      meetingPoint: "Pont de pierre près du moulin",
      summary:
        "Suivez le bief à travers les vergers et cherchez les martins-pêcheurs au retour. Prévoyez des bottes après la pluie.",
      body: [
        directions("Gardez le cours d’eau sur votre droite jusqu’aux deux portails en bois."),
        stop(
          "Ancienne vanne",
          "Les branches basses des saules offrent de bons perchoirs pour la pêche.",
        ),
      ],
    },
  );

  return `Weekend Walks
English calendar   ${new URL("/en/walks", site)}
French calendar    ${new URL("/fr/walks", site)}
Request a date     ${new URL("/en/request-a-date", site)}
Listen and buy     ${new URL("/en/audio", site)}
Visit the shop     ${new URL("/en/shop", site)}

Use HARBOUR10 for 10% off the basket or WALK-DEMO-GIFT-500 for £5 of test credit.
The checkout simulates payment. You can close the tab after choosing to pay.

Sign in as walker@example.com. Run the simulated sign-in command above for the code.
Request five places for a future date. Confirm it under Bookings in Studio.
Refresh My bookings at ${new URL("/en/account", site)} to see the confirmation.`;
}
