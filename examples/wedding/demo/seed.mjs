export default async function seed({ site, staff, importFolder }) {
  await importFolder("days", "texts/days", { publish: true });
  await importFolder("notes", "texts/notes", { publish: true });

  const details = { collection: "details", id: "details" };
  const replyUntil = Temporal.Now.plainDateISO("Europe/London").add({ weeks: 4 }).toString();
  const { revision } = await staff.call("content.save_draft", {
    ...details,
    language: "en",
    values: { replyUntil },
    seo: null,
    revision: null,
  });
  await staff.call("content.publish", { ...details, languages: ["en"], revision });

  const create = (collection, values) =>
    staff.call("records.create", { collection, id: crypto.randomUUID(), values });

  const rowan = await create("tables", { name: "Rowan" });
  const frasers = await create("households", {
    name: "Frasers",
    email: "frasers@example.com",
    invitedTo: ["mehndi", "wedding", "walk"],
    song: "Shout",
  });
  const attending = {
    householdId: frasers.id,
    tableId: rowan.id,
    mehndi: "Yes",
    wedding: "Yes",
    walk: "No",
    bus: true,
  };
  await create("guests", {
    ...attending,
    name: "Iona Fraser",
    dinner: "Trout",
    allergies: "Walnuts",
  });
  await create("guests", {
    ...attending,
    name: "Eilidh Fraser",
    age: "Child",
    dinner: "Children's dinner",
  });
  await staff.call("records.run_action", {
    collection: "households",
    id: frasers.id,
    version: frasers.version,
    action: "send-link",
    language: "en",
    input: {},
  });

  const nowaks = await create("households", {
    name: "Nowakowie",
    email: "nowak@example.com",
    language: "Polish",
  });
  await create("guests", { householdId: nowaks.id, name: "Anna Nowak" });

  return {
    title: "Leela and Tomasz",
    steps: [
      `Open the Frasers' invitation at ${new URL(frasers.values.link.$link.url, site)}`,
      'Choose "Change our answers". Switch Iona from Trout to Vegan and press "Send our answers".',
      'In Studio, open Reports and choose "For the caterer: allergies". Iona at Rowan now has a vegan dinner and a walnut allergy.',
      'Under "Day to day", open Households. Choose Nowakowie, then "Send them their link" and confirm.',
      "Follow the link in the Polish email here. Only Anna is on that invitation.",
    ],
  };
}
