import { FREE_CLASSES_A_MONTH } from "../membership";
import { site } from "../site";

site.on("account.created", async ({ account }) => {
  await site.data.students.upsert({ accountId: account.id }, {});
});

const isMembership = ({ collection, entryId }: { collection: string; entryId: string }) =>
  collection === "courses" && entryId === "all";

site.on("access.started", async ({ eventId, account, ...opened }) => {
  if (!isMembership(opened)) return;
  await site.data.memberMoves.upsert({ event: eventId }, { at: site.now(), move: "Came" });
  await site.email.send({
    to: account.email,
    subject: "The whole music room is yours",
    text: `Every course is open to you now, and ${FREE_CLASSES_A_MONTH} group classes a month are on me.\n\nIf you bought a course in the last two weeks, its price is on its way back to you.\n\nStart here: ${site.url("/you")}`,
  });
});

site.on("access.ended", async ({ eventId, ...closed }) => {
  if (!isMembership(closed)) return;
  await site.data.memberMoves.upsert({ event: eventId }, { at: site.now(), move: "Went" });
});
