import { listOpenCourses } from "./courses";
import { site } from "./site";

/** Homework is for students: people with a course, a class or a lesson. */
export async function isStudent() {
  const [courses, bookings, lessons] = await Promise.all([
    listOpenCourses(),
    site.data.bookings.count(),
    site.data.lessons.count(),
  ]);
  return courses.length + bookings + lessons > 0;
}

export const listHomework = async () =>
  await site.data.homework.all({ orderBy: { createdAt: "desc" } });

export async function sendHomework(homework: {
  who: string;
  note: string | null;
  recording: File;
}) {
  await site.data.homework.create(homework);
  await site.system.email.send({
    to: { staff: "homework.edit" },
    subject: `Homework from ${homework.who}`,
    text: "Listen and answer in Studio, under Homework.",
  });
}
