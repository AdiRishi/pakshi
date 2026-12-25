import { money } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll } from "vitest";

import { site } from "../src/site";

const weekdays = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const file = (name: string, type: string) => new File([name], name, { type });

/** The real site, with prices, a course and nothing else. */
export async function openSchool() {
  const local = await startTestSite(site);
  afterAll(() => local.stop());
  await local.publish("teaching", {
    monthInr: money(1500, "INR"),
    monthGbp: money(24, "GBP"),
    yearInr: money(15_000, "INR"),
    yearGbp: money(240, "GBP"),
    lessonInr: money(2000, "INR"),
    lessonGbp: money(30, "GBP"),
    callLink: "https://zoom.example/alone",
  });
  const lesson = (title: string, free: boolean) => ({
    title,
    free,
    video: file(`${title}.mp4`, "video/mp4"),
    words: [{ tamil: "ஸ ரி க ம", english: "sa ri ga ma" }],
  });
  await local.publish("courses", {
    title: "First steps",
    tamil: "முதல் படிகள்",
    summary: "Seven notes and a drone.",
    priceInr: money(4999, "INR"),
    priceGbp: money(60, "GBP"),
    modules: [
      { title: "The notes", lessons: [lesson("Finding sa", true), lesson("Up the stairs", false)] },
    ],
  });
  const visitor = await local.visitor();
  const dayAhead = (days: number) => visitor.run(async () => site.today({ days }));
  return {
    local,
    visitor,
    dayAhead,
    student: (name: string, paysIn: "INR" | "GBP" = "INR") =>
      local.visitor({ email: `${name}@example.com`, name, paysIn }),
    /** A class at half past six in the evening in Chennai, first in that many days. */
    publishClass: async (title: string, days: number) => {
      const day = await dayAhead(days);
      const weekday = weekdays[new Date(day).getUTCDay()];
      if (!weekday) throw new Error(`${day} has no weekday.`);
      const link = title.toLowerCase().replaceAll(" ", "-");
      const { id } = await local.publish("classes", {
        title,
        about: "We sing together.",
        weekday,
        time: "18:30",
        firstDay: day,
        priceInr: money(800, "INR"),
        priceGbp: money(10, "GBP"),
        callLink: `https://zoom.example/${link}`,
      });
      return { classId: id, starts: await visitor.run(async () => site.at(day, "18:30")) };
    },
  };
}

export const payAt = (sale: { url: string } | { problem: string }) => {
  if ("problem" in sale) throw new Error(sale.problem);
  return sale.url;
};
