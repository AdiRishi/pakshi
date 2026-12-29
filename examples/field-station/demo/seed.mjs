import { mkdir, writeFile } from "node:fs/promises";

export default async function seed({ staff, importFolder }) {
  const today = Temporal.Now.plainDateISO("Europe/London");
  const on = (days) => today.add({ days });
  const named = (days) =>
    on(days).toLocaleString("en-GB", { weekday: "long", day: "numeric", month: "long" });

  await importFolder("home", "demo/home", { publish: true });

  const people = {
    isla: "Isla Munro",
    callum: "Callum Reid",
    morag: "Morag Sinclair",
    ewan: "Ewan Grant",
  };
  for (const [id, name] of Object.entries(people))
    await staff.call("accounts.create", {
      person: { name, email: `${id}@example.com` },
      invite: false,
    });

  const stays = [
    ["callum", 0, 3, 3],
    ["morag", 2, 6, 3],
    ["ewan", 4, 6, 3],
    ["ewan", 6, 9, 2, "Cancelled"],
    ["callum", 6, 8, 4],
    ["isla", 9, 11, 2],
    ["morag", 10, 13, 4],
    ["ewan", 16, 20, 4],
    ["callum", 18, 21, 2],
  ];
  const rows = stays.map(([id, arrival, departure, bunks, status = "Booked"], i) =>
    [i, `${id}@example.com`, people[id], on(arrival), on(departure), bunks, status].join(","),
  );
  await mkdir("demo/bookings");
  await writeFile(
    "demo/bookings/stays.csv",
    ["id,account,volunteer,arrival,departure,bunks,status", ...rows].join("\n"),
  );
  await importFolder("stays", "demo/bookings");

  const warden = await staff.call("staff.invite", { role: "warden", email: "rhona@example.com" });

  return {
    title: "Cairn Field Station",
    steps: [
      `Open the visitor address. Choose 2 bunks, then the nights of ${named(6)} and ${named(7)}.`,
      "Press Sign in and reserve. Use isla@example.com and the code in this terminal. The page returns and books your nights.",
      `Choose 3 bunks on the night of ${named(11)}. The chart shows 1 short. Reserve it to see the refusal.`,
      `Under Your stays, cancel the one from ${named(9)}. Its 2 bunks are free on the chart again.`,
      `In a private window, join as warden. Read who is coming. You can’t change or cancel a stay. ${warden.url}`,
    ],
  };
}
