import { money } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll } from "vitest";

import { site } from "../src/site";
import { weekdayOf } from "../src/when";

const file = (name: string, type: string) => new File([name], name, { type });

/** The real site on Tuesday, 1 December 2026, with prices, two courses and nothing else. */
export async function openSchool() {
  const local = await startTestSite(site, { now: "2026-12-01" });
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
  const publishCourse = (title: string, tamil: string) =>
    local.publish("courses", {
      title,
      tamil,
      summary: "Seven notes and a drone.",
      priceInr: money(4999, "INR"),
      priceGbp: money(60, "GBP"),
      modules: [
        {
          title: "The notes",
          lessons: [lesson("Finding sa", true), lesson("Up the stairs", false)],
        },
      ],
    });
  await publishCourse("First steps", "முதல் படிகள்");
  await publishCourse("Morning songs", "காலைப் பாடல்கள்");
  return {
    local,
    visitor: await local.visitor(),
    student: (name: string, country = "IN") =>
      local.visitor(
        { email: `${name}@example.com`, name },
        { headers: { "cf-ipcountry": country } },
      ),
    /** An hour every week from this day on, at half past six in the evening in Chennai. */
    publishClass: async (title: string, firstDay: string) => {
      const weekday = weekdayOf(firstDay);
      if (!weekday) throw new Error(`${firstDay} has no weekday.`);
      const { id } = await local.publish("classes", {
        title,
        about: "We sing together.",
        weekday,
        time: "18:30",
        firstDay,
        priceInr: money(800, "INR"),
        priceGbp: money(10, "GBP"),
        callLink: `https://zoom.example/${title.toLowerCase().replaceAll(" ", "-")}`,
      });
      return { classId: id, starts: inChennai(firstDay, "18:30") };
    },
  };
}

export const inChennai = (day: string, time: string) => new Date(`${day}T${time}+05:30`);

export const payAt = (sale: { url: string } | { problem: string }) => {
  if ("problem" in sale) throw new Error(sale.problem);
  return sale.url;
};
