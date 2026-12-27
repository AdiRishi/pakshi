import { readFile, writeFile } from "node:fs/promises";

export default async function seed({ site, staff, importFolder }) {
  const today = Temporal.Now.plainDateISO("Europe/London");
  await importFolder("info", "demo/info", { publish: true });
  await importFolder("foods", "spreadsheets");

  // Keep the time left on each lot as it was on the day of the stocktake.
  const stocktake = Temporal.PlainDate.from("2026-12-28");
  const lots = await readFile("spreadsheets/lots.csv", "utf8");
  await writeFile(
    "demo/lots.csv",
    lots.replaceAll(/\d{4}-\d{2}-\d{2}/gu, (useBy) => today.add(stocktake.until(useBy)).toString()),
  );
  await importFolder("lots", "demo");

  await importFolder("partners", "spreadsheets");
  const {
    items: [school],
  } = await staff.call("records.list", {
    collection: "partners",
    show: "all",
    search: "Hill School",
    where: {},
    orderBy: [],
    cursor: null,
    limit: 1,
  });
  await staff.call("accounts.create", {
    person: { name: "Ravi Patel", email: "ravi@example.com", warehouse: true },
    invite: false,
  });
  await staff.call("accounts.create", {
    person: { name: "Asha Roy", email: "asha@example.com", partnerId: school.id },
    invite: false,
  });
  await staff.call("records.create", {
    collection: "shifts",
    id: crypto.randomUUID(),
    values: { name: "Packing", time: "09:00", places: 1 },
  });

  async function referral(values, action, input = {}) {
    const collection = "referrals";
    const { id, version } = await staff.call("records.create", {
      collection,
      id: crypto.randomUUID(),
      values: { partnerId: school.id, day: today.toString(), by: "They collect it", ...values },
    });
    if (action)
      await staff.call("records.run_action", {
        collection,
        id,
        version,
        action,
        language: "en-GB",
        input,
      });
  }

  await referral(
    {
      name: "Sam Pascoe",
      phone: "07700900101",
      address: "2 Fore Street, Gunnislake",
      postcode: "PL18 9AB",
      by: "Van 1",
      adults: 2,
      children: [{ age: 5 }, { age: 7 }, { age: 10 }, { age: 13 }],
      cannotEat: ["Nuts"],
      noCooker: true,
      note: "Please knock. The doorbell is broken.",
    },
    "plan",
  );
  await referral(
    {
      name: "Jo Rowe",
      phone: "07700900102",
      address: "8 Ferry Road, Calstock",
      postcode: "PL18 9QA",
      adults: 1,
      children: [{ age: 2 }],
      cannotEat: ["Milk"],
      noFridge: true,
    },
    "plan",
  );
  const kit = {
    name: "Kit Lane",
    phone: "07700900103",
    address: "4 Chapel Road, Gunnislake",
    postcode: "PL18 9DB",
    adults: 2,
    children: [{ age: 8 }],
  };
  await referral({ ...kit, day: today.subtract({ days: 1 }).toString() }, "cancel", {
    answer: "Kit missed the bus. Please send a new request for tomorrow.",
  });
  await referral({ ...kit, note: "Kit has a lift today and can collect before noon." });

  return {
    title: "Tamar Valley Food Bank",
    steps: [
      "In Studio, open Reports, then What is on the shelves. A3 has six tins of tuna.",
      `Sign in at ${new URL("/sign-in", site)} as ravi@example.com. Use the code in this terminal.`,
      "Under Volunteer shifts, choose Reserve a place for Packing. Look for Reserved.",
      "In Studio, open Day to day, then Shift bookings. Open Ravi Patel and choose Save attendance.",
      "Tick Present and save. Reload the warehouse page to see Present.",
      "Open Sam Pascoe. Check No nuts and No cooker. Choose Packed to use the last six tins.",
      "Open Van 1 and choose Delivered. Sam's stop should say delivered.",
      "Reopen the shelves report. A3 is empty. On the public site, the tuna shelf has five gaps.",
    ],
  };
}
