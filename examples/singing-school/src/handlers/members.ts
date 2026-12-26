import { FREE_CLASSES_A_MONTH, site } from "../site";

const isMembership = ({ collection, entryId }: { collection: string; entryId: string }) =>
  collection === "courses" && entryId === "all";

site.on("access.started", {
  name: "Welcome a member",
  async run({ eventId, account, ...opened }) {
    if (!isMembership(opened)) return;
    await site.system.data.memberMoves.upsert({ event: eventId }, { at: site.now(), move: "Came" });
    if (!account.email) return;
    await site.system.email.send({
      to: account.email,
      subject: "The whole music room is yours",
      text: `Every course is open to you now, and ${FREE_CLASSES_A_MONTH} group classes a month are on me.\n\nStart here: ${site.url("/you")}`,
    });
  },
});

site.on("access.ended", {
  name: "Note that a member left",
  async run({ eventId, ...closed }) {
    if (!isMembership(closed)) return;
    await site.system.data.memberMoves.upsert({ event: eventId }, { at: site.now(), move: "Went" });
  },
});
