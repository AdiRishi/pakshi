import { content, defineSite, field, records, single } from "pakshi";

import { CHENNAI, weekdays } from "./when";

export const FREE_CLASSES_A_MONTH = 2;

const recordings = [
  "audio/mpeg",
  "audio/mp4",
  "audio/x-m4a",
  "audio/aac",
  "audio/ogg",
  "audio/webm",
  "audio/wav",
  "audio/x-wav",
  "video/mp4",
  "video/quicktime",
  "video/webm",
];

export const site = defineSite({
  name: "Asha’s Music Room",
  timeZone: CHENNAI,
  languages: ["en-IN"],
  email: { from: "Asha <asha@musicroom.example>" },
  accounts: {
    join: "anyone",
    fields: {
      paysIn: field.select({
        options: ["INR", "GBP"],
        optional: true,
        visitor: "hidden",
        label: "Pays in",
        help: "Set by the country of their first purchase. Change it when somebody moves.",
      }),
      wantsLetters: field.boolean({ default: true, label: "Send me Asha’s letters" }),
    },
  },
  payments: { currencies: { INR: "razorpay", GBP: "stripe" } },
  pages: {
    signIn: "/come-in",
    account: "/you/details",
    payment: "/pay",
    look: {
      accent: "#8b2e22",
      background: "#eef5ec",
      text: "#17322e",
      font: "/fonts/anek-tamil.woff2",
      headingFont: "/fonts/arima.woff2",
    },
  },
  data: {
    home: single({
      path: "/",
      label: "Home page",
      fields: {
        headline: field.text({ default: "Come in, the tambura is already humming" }),
        welcome: field.text({
          multiline: true,
          default:
            "I am Asha. I teach Carnatic singing from my music room in Chennai, to grown-ups who sing for joy and to children whose grandparents won’t stop asking. You need a voice, a quiet corner and a sense of humour.",
        }),
        about: field.text({
          multiline: true,
          default:
            "I learned to sing on the floor of my teacher’s front room, between the ironing and the coffee. She never once said “wrong”. She laughed, sang it again, and waited for me. I teach the same way, only now the front room reaches as far as Toronto.",
        }),
      },
    }),
    teaching: single({
      label: "Prices and lessons",
      fields: {
        monthInr: field.money({ currency: "INR", label: "Membership for a month, in rupees" }),
        monthGbp: field.money({ currency: "GBP", label: "Membership for a month, in pounds" }),
        yearInr: field.money({ currency: "INR", label: "Membership for a year, in rupees" }),
        yearGbp: field.money({ currency: "GBP", label: "Membership for a year, in pounds" }),
        lessonInr: field.money({ currency: "INR", label: "A lesson alone, in rupees" }),
        lessonGbp: field.money({ currency: "GBP", label: "A lesson alone, in pounds" }),
        callLink: field.text({
          format: "url",
          private: true,
          label: "Zoom link for lessons alone",
          help: "Only people with a lesson get it, by email.",
        }),
      },
    }),
    courses: content({
      label: "Courses",
      path: "/courses/$slug",
      fields: {
        title: field.text({ maxLength: 80 }),
        tamil: field.text({ label: "Title in Tamil script", maxLength: 80 }),
        slug: field.slug({ from: "title" }),
        summary: field.text({ multiline: true, maxLength: 400 }),
        priceInr: field.money({ currency: "INR", label: "Price in rupees" }),
        priceGbp: field.money({ currency: "GBP", label: "Price in pounds" }),
        modules: field.list({
          fields: {
            title: field.text(),
            lessons: field.list({
              fields: {
                title: field.text(),
                free: field.boolean({ label: "Free for everybody" }),
                video: field.file({
                  private: true,
                  types: ["video/mp4", "video/webm"],
                  maxMb: 3000,
                }),
                subtitles: field.transcript({ from: "video", private: true, optional: true }),
                notation: field.file({
                  private: true,
                  optional: true,
                  types: ["application/pdf"],
                  label: "Notation as a PDF",
                }),
                track: field.file({
                  private: true,
                  optional: true,
                  types: ["audio/mpeg", "audio/mp4"],
                  maxMb: 100,
                  label: "Track to practise with",
                }),
                words: field.list({
                  private: true,
                  optional: true,
                  label: "Words of the music",
                  fields: {
                    tamil: field.text({ label: "In Tamil script" }),
                    english: field.text({ label: "In English letters" }),
                    meaning: field.text({ optional: true }),
                  },
                }),
              },
            }),
          },
        }),
      },
    }),
    classes: content({
      label: "Weekly classes",
      fields: {
        title: field.text({ maxLength: 80 }),
        about: field.text({ multiline: true, maxLength: 400 }),
        weekday: field.select({
          options: weekdays,
          help: "To move a class, give it a last day and add a new one. People who have booked keep their time.",
        }),
        time: field.time({ label: "Starts at, in Chennai" }),
        minutes: field.number({ min: 30, max: 180, default: 60 }),
        places: field.number({ min: 1, max: 8, default: 8 }),
        firstDay: field.date(),
        lastDay: field.date({ optional: true }),
        priceInr: field.money({ currency: "INR", label: "Price in rupees" }),
        priceGbp: field.money({ currency: "GBP", label: "Price in pounds" }),
        callLink: field.text({
          format: "url",
          private: true,
          label: "Zoom link",
          help: "Only people with a place get it, by email.",
        }),
      },
    }),
    concerts: content({
      label: "Concerts",
      path: "/concerts/$slug",
      fields: {
        title: field.text({ maxLength: 80 }),
        tamil: field.text({ label: "Title in Tamil script", maxLength: 80 }),
        slug: field.slug({ from: "title" }),
        starts: field.datetime(),
        hall: field.text(),
        address: field.text({ multiline: true }),
        about: field.text({ multiline: true }),
        seats: field.number({ min: 1, default: 200 }),
        priceInr: field.money({ currency: "INR", label: "Ticket in rupees" }),
        priceGbp: field.money({ currency: "GBP", label: "Ticket in pounds" }),
      },
      indexes: ["starts"],
    }),
    bookings: records({
      label: "Places in classes",
      owned: true,
      whenAccountDeleted: "delete",
      staff: "read",
      fields: {
        classId: field.reference({ to: "classes" }),
        starts: field.datetime(),
        who: field.text({ maxLength: 60, label: "Who comes" }),
        timeZone: field.text({ label: "Their time zone" }),
      },
      capacity: { max: { classId: "places" }, per: ["starts"] },
      unique: [["accountId", "classId", "starts", "who"]],
      indexes: ["starts", ["accountId", "starts"]],
    }),
    lessons: records({
      label: "Lessons alone",
      owned: true,
      whenAccountDeleted: "delete",
      staff: "read",
      fields: {
        starts: field.datetime(),
        ends: field.datetime(),
        who: field.text({ maxLength: 60, label: "Who comes" }),
        timeZone: field.text({ label: "Their time zone" }),
      },
      capacity: { max: 1, during: ["starts", "ends"] },
      indexes: ["starts", ["accountId", "starts"]],
    }),
    openHours: records({
      label: "Hours for lessons alone",
      fields: {
        starts: field.datetime({ label: "From" }),
        ends: field.datetime({ label: "Until", help: "A lesson takes 45 minutes." }),
      },
      capacity: { max: 1, during: ["starts", "ends"] },
      indexes: ["ends"],
    }),
    homework: records({
      label: "Homework",
      owned: true,
      whenAccountDeleted: "delete",
      staff: "read",
      fields: {
        who: field.text({ maxLength: 60, label: "Who sings" }),
        note: field.text({ multiline: true, optional: true, maxLength: 1000 }),
        recording: field.file({ types: recordings }),
        answer: field.text({ multiline: true, optional: true }),
        answerRecording: field.file({ optional: true, types: recordings, maxMb: 100 }),
        answered: field.boolean(),
      },
      todo: { answered: false },
      indexes: [["accountId", "createdAt"], "createdAt"],
    }),
    letters: records({
      label: "Letters",
      fields: {
        subject: field.text({ maxLength: 120 }),
        text: field.text({ multiline: true, help: "An empty line starts a new paragraph." }),
        sentAt: field.datetime({ optional: true, staff: "read" }),
      },
      indexes: ["createdAt"],
    }),
    tickets: records({
      label: "Concert tickets",
      fields: {
        concertId: field.reference({ to: "concerts" }),
        name: field.text({ maxLength: 80 }),
        email: field.text({ format: "email" }),
        arrived: field.boolean({ staff: "read" }),
        link: field.privateLink({ path: "/tickets/$token" }),
      },
      capacity: { max: { concertId: "seats" } },
      indexes: [["concertId", "name"]],
    }),
    daysOff: records({
      label: "Classes called off",
      fields: {
        classId: field.reference({ to: "classes", whenDeleted: "delete" }),
        starts: field.datetime(),
      },
      unique: [["classId", "starts"]],
      indexes: ["starts"],
    }),
    letterLinks: records({
      owned: true,
      whenAccountDeleted: "delete",
      staff: "hidden",
      fields: { link: field.privateLink({ path: "/letters/$token" }) },
      unique: ["accountId"],
    }),
    progress: records({
      label: "Practice",
      owned: true,
      whenAccountDeleted: "delete",
      staff: "read",
      fields: {
        courseId: field.reference({ to: "courses", whenDeleted: "delete" }),
        lessonId: field.text(),
        seconds: field.number({ min: 0, default: 0, label: "Stopped at second" }),
        done: field.boolean(),
      },
      unique: [["accountId", "courseId", "lessonId"]],
      indexes: [["accountId", "updatedAt"], "updatedAt"],
    }),
    memberMoves: records({
      staff: "hidden",
      fields: {
        at: field.datetime(),
        move: field.select({ options: ["Came", "Went"] }),
        event: field.text(),
      },
      unique: ["event"],
      indexes: ["at"],
    }),
    /** Apart from the booking, because a late cancellation removes the booking and not this. */
    freePlaces: records({
      label: "Free classes of members",
      owned: true,
      whenAccountDeleted: "delete",
      staff: "hidden",
      fields: { month: field.text() },
      capacity: { max: FREE_CLASSES_A_MONTH, per: ["accountId", "month"] },
    }),
  },
});
