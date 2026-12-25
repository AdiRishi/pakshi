# Asha’s Music Room

The website of a Carnatic singing teacher in Chennai whose students live in four time zones. They watch courses, meet in weekly group classes, book lessons alone, send homework, and come to a concert once a year. Asha, her prices and her students are invented. The songs are old and belong to everybody.

## Run it

From the root of this repository, run `pnpm install && pnpm compile` once. Then, in this folder:

```sh
pnpm dev
pnpm pakshi import teaching example-content/teaching --local --publish
pnpm pakshi import courses example-content/courses --local --publish
pnpm pakshi import classes example-content/classes --local --publish
pnpm pakshi import concerts example-content/concerts --local --publish
```

Leave `pnpm dev` running while you import. Then open Studio, add a few **Hours for lessons alone**, and repeat them every week. No keys are needed, because payments are simulated.

`pnpm check` builds the site, runs the tests and checks the types.

## What Asha decided, and where it is

| Rule                                                                                                       | File                                              |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| Rupees in India, pounds everywhere else. The country of the first purchase decides for good.               | `src/buyers.ts`                                   |
| Eight people in a class. Asha is never booked twice, by a class or by a lesson.                            | `src/site.ts`, `src/timetable.ts`                 |
| Members get two classes a month for free.                                                                  | `src/site.ts`, `src/timetable.ts`                 |
| Until 24 hours before, the money or the free class comes back.                                             | `src/timetable.ts`                                |
| Whoever buys a course and joins within 14 days gets its price off the first payment, and keeps the course. | `src/membership.ts`                               |
| Homework is deleted for good after a year.                                                                 | `src/handlers/homework.ts`                        |
| A link in each letter stops the letters.                                                                   | `src/letters.ts`, `src/routes/letters.$token.tsx` |
| Numbers and quiet students on the first of the month                                                       | `src/numbers.ts`, `src/handlers/reports.ts`       |

## Parts of Pakshi in it

- `content()` with lessons in modules, and private videos, PDFs and tracks inside a list
- `payments.start` with `creates`, `opens`, `every` and `first`, in two currencies
- `payments.all` for the numbers of each month
- `capacity` for places in a class, for one teacher at a time, and for the free classes of each member in a month
- Refunds that also give a free class back, because they undo everything that the payment made
- `access` for courses, and events when a membership starts and ends
- A workflow for each booking that sends the link the day before and an hour before
- A letter to every account that wants one, with the stop button of Gmail and others
- Buttons in Studio to call off a class, answer homework, repeat opening hours and send a letter
- `waiting`, so that Studio counts the homework that nobody has answered
- Private links for concert tickets and to stop the letters
- Pakshi’s sign-in, payment and account pages inside the pages of the site
- `pakshi import` for the courses, classes, prices and the concert
