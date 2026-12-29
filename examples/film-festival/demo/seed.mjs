export default async function seed({ site, importFolder }) {
  await importFolder("films", "programme/films", { publish: true });
  await importFolder("screenings", "programme/screenings", { publish: true });

  const evening = new URL("/?day=saturday&hall=old-mill&captions=yes#programme", site);
  return {
    title: "Scree Mountain Film Festival",
    steps: [
      `Open Saturday's captioned films at the Old Mill. ${evening}`,
      "Follow The Wind Holds. The page still says when it was due to start and why it is cancelled.",
      'In Studio, open Screenings and choose "A Line Through Rain (Saturday, Old Mill)". Set Status to Cancelled, write a public note and publish.',
      "Reload the first address. Both cancelled films keep their place in the programme.",
      'Choose "All days", "All halls" and "All screenings", then print. The weekend fits on one landscape page.',
    ],
  };
}
