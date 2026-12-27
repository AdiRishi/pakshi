import { copyFile, cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";

import evening from "../example-content/classes/evening-voices.json" with { type: "json" };
import children from "../example-content/classes/small-voices.json" with { type: "json" };
import concert from "../example-content/concerts/margazhi-2027.json" with { type: "json" };
import { CHENNAI, weekdayOf } from "../src/when.ts";

const term = "demo/term";

async function publishCourses(today, importFolder) {
  const courses = `${term}/courses`;
  await cp("example-content/courses", courses, { recursive: true });
  const publishedAt = today.subtract({ months: 1 }).toString();
  for (const file of await readdir(courses)) {
    if (!file.endsWith(".json")) continue;
    const path = `${courses}/${file}`;
    const course = JSON.parse(await readFile(path, "utf8"));
    await writeFile(path, JSON.stringify({ ...course, publishedAt }));
  }
  await importFolder("courses", courses, { publish: true });
}

async function publishConcert(today, importFolder) {
  const concerts = `${term}/concerts`;
  await mkdir(concerts);
  const year = today.month === 1 && today.day < 10 ? today.year : today.year + 1;
  const fields = { ...concert.fields, starts: `${year}-01-10T10:30` };
  await writeFile(`${concerts}/margazhi.json`, JSON.stringify({ fields }));
  await importFolder("concerts", concerts, { publish: true });
}

async function weeklyClass(day, group, template) {
  const weekday = weekdayOf(day.toString());
  const id = `${group}-${weekday}`;
  const firstDay = day.subtract({ weeks: 1 }).toString();
  const fields = { ...template.fields, weekday, firstDay };
  await writeFile(`${term}/classes/${id}.json`, JSON.stringify({ fields }));
  return { meeting: `${id},${day}T${fields.time}`, lastWeek: `${id},${firstDay}T${fields.time}` };
}

async function openTerm(today, importFolder) {
  await mkdir(`${term}/classes`);
  const bookings = ["account,classId,starts,who,timeZone,present"];
  for (const day of [today, today.add({ days: 1 })]) {
    const small = await weeklyClass(day, "small", children);
    const adults = await weeklyClass(day, "evening", evening);
    bookings.push(
      `jay@example.com,${small.lastWeek},Lina,Europe/London,true`,
      `ram@example.com,${adults.lastWeek},Ram Kumar,${CHENNAI},true`,
      `meena@example.com,${small.meeting},Tara,${CHENNAI},false`,
      `jay@example.com,${small.meeting},Lina,Europe/London,false`,
      `sudha@example.com,${small.meeting},Arun,${CHENNAI},false`,
      `ram@example.com,${adults.meeting},Ram Kumar,${CHENNAI},false`,
      `nina@example.com,${adults.meeting},Nina Joseph,Europe/London,false`,
    );
  }
  await writeFile(`${term}/bookings.csv`, bookings.join("\n"));
  await importFolder("classes", `${term}/classes`, { publish: true });
  await importFolder("bookings", term);

  const hours = ["id,starts,ends"];
  for (const days of [1, 3, 8, 10]) {
    const day = today.add({ days });
    hours.push(`${day},${day}T10:00,${day}T11:30`);
  }
  await writeFile(`${term}/openHours.csv`, hours.join("\n"));
  await importFolder("openHours", term);
}

async function recordLastWeeksTransfer(today, staff) {
  const { id } = await staff.call("money.ask", {
    title: "Lina’s two Small voices classes",
    amount: { $money: [2 * children.fields.price.GBP * 100, "GBP"] },
    buyer: { name: "Jay Thomas", email: "jay@example.com" },
    language: null,
    due: null,
    sends: false,
    once: crypto.randomUUID(),
  });
  await staff.call("money.record", {
    payment: id,
    way: "transfer",
    day: today.subtract({ weeks: 1 }).toString(),
    buyer: null,
  });
}

export default async function seed({ staff, importFolder }) {
  const today = Temporal.Now.plainDateISO(CHENNAI);
  await mkdir(term);
  await importFolder("teaching", "example-content/teaching", { publish: true });
  await publishCourses(today, importFolder);
  await publishConcert(today, importFolder);
  await importFolder("accounts", "demo");
  await openTerm(today, importFolder);
  await recordLastWeeksTransfer(today, staff);
  await copyFile("example-content/courses/practise.mp3", "demo/practise.mp3");
  await importFolder("homework", "demo");

  const tutor = await staff.call("staff.invite", { role: "tutor", email: "asha@example.com" });
  const observer = await staff.call("staff.invite", { role: "observer", email: "raj@example.com" });

  return {
    title: "Asha’s Music Room",
    steps: [
      "Choose Come in. Use meena@example.com and the code in this terminal to see Tara’s booking.",
      "In Classes, book the next Evening voices for Meena Raman. Confirm the price and choose Pay at the pretend bank.",
      `Join as tutor. In Small voices, mark Tara present and save attendance. Reload Meena’s room. ${tutor.url}`,
      `Join as observer in a private window. Check Tara’s attendance without payment details or controls. ${observer.url}`,
      "Open the Studio link as owner. Answer Tara’s homework and read the reply in Meena’s room.",
    ],
  };
}
