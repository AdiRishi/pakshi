import { field, query } from "pakshi";

import { currencyOfCountry, readPrices, readWaitingPayment } from "./buyers";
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
import { DAYS_TO_CHANGE_YOUR_MIND, offerMembership, readMembership } from "./membership";
import { FREE_CLASSES_A_MONTH, site } from "./site";
import {
  calledOff,
  cancellationFor,
  countFreePlaces,
  listFreeTimes,
  listOpenMeetings,
} from "./timetable";
import { CHENNAI, dateInChennai, momentIn } from "./when";

/** What every page shows at the door. */
export const openDoor = query(async () => {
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
  const courses = await listCourses(currencyOfCountry());
  return courses.map((course) => {
    const lessons = lessonsOf(course);
    return {
      id: course.id,
      slug: course.slug,
      title: course.title,
      tamil: course.tamil,
      summary: course.summary,
      price: course.price.text,
      lessons: lessons.length,
      free: lessons.filter(({ free }) => free).length,
    };
  });
};

async function showMeeting({
  weekly,
  starts,
}: Awaited<ReturnType<typeof listOpenMeetings>>[number]) {
  return {
    classId: weekly.id,
    title: weekly.title,
    places: weekly.places,
    starts,
    left: await site.data.bookings.left({ classId: weekly.id, starts }),
  };
}

/** Who came before, so that a parent doesn't type the names of the children again. */
const listNames = async () => {
  const account = await site.accounts.current();
  if (!account) return [];
  const [{ items: bookings }, { items: lessons }] = await Promise.all([
    site.data.bookings.list({ orderBy: { createdAt: "desc" }, limit: 25 }),
    site.data.lessons.list({ orderBy: { createdAt: "desc" }, limit: 25 }),
  ]);
  const names = [...bookings, ...lessons].map(({ who }) => who);
  return [...new Set(account.name ? [account.name, ...names] : names)];
};

export const openHome = query(async () => {
  const [home, courses, meetings] = await Promise.all([
    site.data.home.get(),
    showCourses(),
    listOpenMeetings(),
  ]);
  const { headline, welcome, about } = home;
  const classes = await Promise.all(meetings.slice(0, 3).map(showMeeting));
  return { headline, welcome, about, courses, classes };
});

export const openCourses = query(showCourses);

export const openCourse = query({
  input: { slug: field.text(), payment: field.text({ optional: true }) },
  run: async ({ input }) => {
    const [course, waitsFor] = await Promise.all([
      readCourse(input.slug),
      readWaitingPayment(input.payment),
    ]);
    return { ...course, waitsFor };
  },
});

export const openLesson = query({
  input: { slug: field.text(), lessonId: field.text() },
  run: ({ input }) => readLesson(input.slug, input.lessonId),
});

export const openClasses = query(async () => {
  const [meetings, account, membership, names] = await Promise.all([
    listOpenMeetings(currencyOfCountry()),
    site.accounts.current(),
    readMembership(),
    listNames(),
  ]);
  const classes = await Promise.all(
    meetings.map(async (meeting) => ({
      ...(await showMeeting(meeting)),
      about: meeting.weekly.about,
      minutes: meeting.weekly.minutes,
      price: meeting.weekly.price.text,
      freePlaces: account ? await countFreePlaces(account.id, membership, meeting.starts) : 0,
    })),
  );
  return { classes, names, freeAMonth: FREE_CLASSES_A_MONTH };
});

export const openLessons = query(async () => {
  const [times, prices, names] = await Promise.all([
    listFreeTimes(),
    readPrices(currencyOfCountry()),
    listNames(),
  ]);
  return {
    times: times.map(({ starts }) => starts),
    price: prices.lesson.text,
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
      renewal: plan.renewal,
      lastPaymentFailed: plan.lastPaymentFailed,
      manageUrl: plan.manageUrl,
    },
  };
};

export const openMembership = query(async () => {
  const [{ recentCourses, month, year }, membership] = await Promise.all([
    offerMembership(currencyOfCountry()),
    showMembership(),
  ]);
  const show = ({ price, first }: typeof month) => ({
    price: price.text,
    first: first.minorUnits < price.minorUnits ? (first.minorUnits ? first.text : "nothing") : null,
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

export const openRoom = query({
  signedIn: true,
  input: { payment: field.text({ optional: true }) },
  run: async ({ input, account: { name } }) => {
    const now = site.now();
    const ahead = { where: { starts: { gt: now } } };
    const [bookings, daysOff, lessons, courses, progress, membership, attended] = await Promise.all(
      [
        site.data.bookings.all({ ...ahead, include: { class: true } }),
        site.system.data.daysOff.all(ahead),
        site.data.lessons.all(ahead),
        listOpenCourses(),
        site.data.progress.all({ orderBy: { updatedAt: "desc" } }),
        showMembership(),
        site.data.bookings.list({
          where: { present: true },
          orderBy: { starts: "desc" },
          include: { class: true },
          limit: 5,
        }),
      ],
    );
    return {
      name,
      attendance: attended.items.map(({ id, who, starts, class: weekly }) => ({
        id,
        who,
        starts,
        title: weekly?.title ?? "Group class",
      })),
      waitsFor: await readWaitingPayment(input.payment),
      membership,
      visits: [
        ...bookings
          .filter(({ classId, starts }) => !calledOff(daysOff, classId, starts))
          .map((booking) => ({
            kind: "class" as const,
            title: booking.class?.title ?? "Group class",
            ...booking,
          })),
        ...lessons.map((lesson) => ({
          kind: "lesson" as const,
          title: "A lesson alone",
          ...lesson,
        })),
      ]
        .map(({ kind, id, title, who, starts, paymentId }) => ({
          kind,
          id,
          title,
          who,
          starts,
          cancellation: cancellationFor({ starts, paymentId }, now).message,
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
  },
});

export const openHomework = query({
  signedIn: true,
  run: async () => {
    const [homework, names, isOneOfThem] = await Promise.all([
      listHomework(),
      listNames(),
      isStudent(),
    ]);
    return {
      names,
      isStudent: isOneOfThem,
      homework: homework.map(
        ({ id, createdAt, who, note, recording, answer, answerRecording }) => ({
          id,
          sent: dateInChennai(createdAt),
          who,
          note,
          recording,
          answer,
          answerRecording,
        }),
      ),
    };
  },
});

export const openConcert = query({
  input: { slug: field.text() },
  run: ({ input }) => readConcert(input.slug),
});

export const openTicket = query({
  input: { token: field.text() },
  run: ({ input }) => readTicket(input.token),
});
