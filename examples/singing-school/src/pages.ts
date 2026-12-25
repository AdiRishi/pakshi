import { notFound } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { currencyOfVisitor, inCurrency, priceOf, readWaitingPayment } from "./buyers";
import { nextConcert, readConcert, readTicket } from "./concerts";
import {
  goOnWith,
  lessonsOf,
  listCourses,
  listOpenCourses,
  readCourse,
  readLesson,
} from "./courses";
import { isStudent, listHomework } from "./homework";
import { isLetterLink } from "./letters";
import {
  DAYS_TO_CHANGE_YOUR_MIND,
  FREE_CLASSES_A_MONTH,
  offerMembership,
  readMembership,
} from "./membership";
import { site } from "./site";
import { canStillCancel, countFreePlaces, listFreeTimes, listOpenMeetings } from "./timetable";
import { CHENNAI, dateInChennai, momentIn } from "./when";

/** What every page shows at the door. */
export const openDoor = createServerFn().handler(async () => {
  const [account, concert] = await Promise.all([site.accounts.current(), nextConcert()]);
  return {
    signedIn: account !== null,
    concert: concert && {
      slug: concert.slug,
      title: concert.title,
      tamil: concert.tamil,
      hall: concert.hall,
      when: momentIn(CHENNAI, concert.starts),
    },
  };
});

const showCourses = async () => {
  const [courses, currency] = await Promise.all([listCourses(), currencyOfVisitor()]);
  return courses.map((course) => {
    const lessons = lessonsOf(course);
    return {
      id: course.id,
      slug: course.slug,
      title: course.title,
      tamil: course.tamil,
      summary: course.summary,
      price: priceOf(currency, course).text,
      lessons: lessons.length,
      free: lessons.filter(({ free }) => free).length,
    };
  });
};

const listClasses = async () => {
  const [meetings, currency, account, membership] = await Promise.all([
    listOpenMeetings(),
    currencyOfVisitor(),
    site.accounts.current(),
    readMembership(),
  ]);
  return Promise.all(
    meetings.map(async ({ weekly, starts }) => ({
      classId: weekly.id,
      title: weekly.title,
      about: weekly.about,
      minutes: weekly.minutes,
      places: weekly.places,
      starts,
      left: await site.data.bookings.left({ classId: weekly.id, starts }),
      price: priceOf(currency, weekly).text,
      freePlaces: account ? await countFreePlaces(account.id, membership, starts) : 0,
    })),
  );
};

/** Who came before, so that a parent doesn't type the names of the children again. */
const listNames = async () => {
  const account = await site.accounts.current();
  if (!account) return [];
  const [{ items: bookings }, { items: lessons }] = await Promise.all([
    site.data.bookings.mine.list({ orderBy: { createdAt: "desc" } }),
    site.data.lessons.mine.list({ orderBy: { createdAt: "desc" } }),
  ]);
  const names = [...bookings, ...lessons].map(({ who }) => who);
  return [...new Set(account.name ? [account.name, ...names] : names)];
};

export const openHome = createServerFn().handler(async () => {
  const [home, courses, classes] = await Promise.all([
    site.data.home.get(),
    showCourses(),
    listClasses(),
  ]);
  const { headline, welcome, about, seo } = home;
  return { headline, welcome, about, seo, courses, classes: classes.slice(0, 3) };
});

export const openCourses = createServerFn().handler(showCourses);

export const openCourse = createServerFn()
  .validator(z.object({ slug: z.string(), payment: z.string().optional() }))
  .handler(async ({ data }) => ({
    ...(await readCourse(data.slug)),
    waitsFor: await readWaitingPayment(data.payment),
  }));

export const openLesson = createServerFn()
  .validator(z.object({ slug: z.string(), lessonId: z.string() }))
  .handler(({ data }) => readLesson(data.slug, data.lessonId));

export const openClasses = createServerFn().handler(async () => ({
  classes: await listClasses(),
  names: await listNames(),
  freeAMonth: FREE_CLASSES_A_MONTH,
}));

export const openLessons = createServerFn().handler(async () => {
  const [times, prices, currency, names] = await Promise.all([
    listFreeTimes(),
    site.data.teaching.get(),
    currencyOfVisitor(),
    listNames(),
  ]);
  return {
    times: times.map(({ starts }) => starts),
    price: inCurrency(currency, { inr: prices.lessonInr, gbp: prices.lessonGbp }).text,
    names,
  };
});

const showMembership = async () => {
  const membership = await readMembership();
  if (!membership) return null;
  const { plan } = membership;
  return {
    plan: plan && {
      every: plan.every,
      price: plan.amount.text,
      paidUntil: dateInChennai(plan.paidUntil),
      stopped: plan.renewal === "off",
      lastPaymentFailed: plan.lastPaymentFailed,
      manageUrl: plan.manageUrl,
    },
  };
};

export const openMembership = createServerFn().handler(async () => {
  const [{ recentCourses, month, year }, membership] = await Promise.all([
    currencyOfVisitor().then(offerMembership),
    showMembership(),
  ]);
  const show = ({ price, first }: typeof month) => ({
    price: price.text,
    first: first.minor < price.minor ? (first.minor ? first.text : "nothing") : null,
  });
  return {
    month: show(month),
    year: show(year),
    freeAMonth: FREE_CLASSES_A_MONTH,
    daysToChange: DAYS_TO_CHANGE_YOUR_MIND,
    recentCourses,
    membership,
  };
});

export const openRoom = createServerFn()
  .validator(z.object({ payment: z.string().optional() }))
  .handler(async ({ data }) => {
    const { name } = await site.accounts.require();
    const ahead = { where: { starts: { gt: site.now() } }, limit: 100 } as const;
    const [bookings, lessons, courses, { items: progress }, membership] = await Promise.all([
      site.data.bookings.mine.list({ ...ahead, include: { class: true } }),
      site.data.lessons.mine.list(ahead),
      listOpenCourses(),
      site.data.progress.mine.list({ orderBy: { updatedAt: "desc" }, limit: 100 }),
      showMembership(),
    ]);
    return {
      name,
      waitsFor: await readWaitingPayment(data.payment),
      membership,
      visits: [
        ...bookings.items.map((booking) => ({
          kind: "class" as const,
          title: booking.class?.title ?? "Group class",
          ...booking,
        })),
        ...lessons.items.map((lesson) => ({
          kind: "lesson" as const,
          title: "A lesson alone",
          ...lesson,
        })),
      ]
        .map(({ kind, id, title, who, starts }) => ({
          kind,
          id,
          title,
          who,
          starts,
          givesBack: canStillCancel(starts),
        }))
        .toSorted((one, two) => +one.starts - +two.starts),
      courses: courses.map((course) => {
        const mine = progress.filter(({ courseId }) => courseId === course.id);
        return {
          id: course.id,
          slug: course.slug,
          title: course.title,
          tamil: course.tamil,
          started: mine.length > 0,
          done: mine.filter(({ done }) => done).length,
          total: lessonsOf(course).length,
          goOn: goOnWith(course, mine),
        };
      }),
    };
  });

export const openHomework = createServerFn().handler(async () => {
  const homework = await listHomework();
  return {
    names: await listNames(),
    isStudent: await isStudent(),
    homework: homework.map(({ id, createdAt, who, note, recording, answer, answerRecording }) => ({
      id,
      sent: dateInChennai(createdAt),
      who,
      note,
      recording,
      answer,
      answerRecording,
    })),
  };
});

export const openConcert = createServerFn()
  .validator(z.object({ slug: z.string() }))
  .handler(({ data }) => readConcert(data.slug));

export const openTicket = createServerFn()
  .validator(z.object({ token: z.string() }))
  .handler(({ data }) => readTicket(data.token));

export const openLetterLink = createServerFn()
  .validator(z.object({ token: z.string() }))
  .handler(async ({ data }) => {
    if (!(await isLetterLink(data.token))) throw notFound();
  });
