import { site } from "../site";

site.on("seats.sold", {
  name: "Send the ticket",
  async run({ row, place, email }) {
    await site.system.email.send({
      to: email,
      subject: "Your ticket",
      text: `Row ${row}, seat ${place}. Show this at the door.`,
    });
  },
});
