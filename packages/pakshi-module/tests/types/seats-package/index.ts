import { defineExtension } from "@pakshi/module";
import { field, records, type Money } from "pakshi";

/** Sells numbered seats, one buyer for each. */
export const seats = defineExtension({
  id: "pakshi-seats",
  needs: ["accounts", "payments"],
  data: {
    tickets: records({
      label: "Seats",
      owned: true,
      whenAccountDeleted: "delete",
      staff: "read",
      fields: {
        event: field.text(),
        row: field.number({ min: 1 }),
        place: field.number({ min: 1 }),
      },
      unique: [["event", "row", "place"]],
    }),
  },
  events: {
    sold: { event: field.text(), row: field.number(), place: field.number(), email: field.text() },
  },
  setup(own, options: { rows: number; perRow: number }) {
    own.on("payment.paid", {
      name: "Tell the site what was sold",
      async run({ payment, created }) {
        for (const { event, row, place } of created.tickets)
          await own.emit("sold", { event, row, place, email: payment.buyer.email });
      },
    });
    return {
      /** Holds the seat while the visitor pays at `url`. Refusal: "duplicate" if someone else has it. */
      async buy(seat: {
        event: string;
        row: number;
        place: number;
        title: string;
        amount: Money;
        returnTo: `/${string}`;
      }): Promise<{ readonly url: string }> {
        const { event, row, place, title, amount, returnTo } = seat;
        if (row > options.rows || place > options.perRow)
          throw new Error(`There is no seat ${row}-${place}.`);
        return own.payments.start({
          title,
          amount,
          returnTo,
          creates: { tickets: { event, row, place } },
        });
      },
      /** The seats that are sold. */
      async sold(
        event: string,
      ): Promise<readonly { readonly row: number; readonly place: number }[]> {
        const tickets = await Array.fromAsync(own.system.data.tickets.all({ where: { event } }));
        return tickets.map(({ row, place }) => ({ row, place }));
      },
    };
  },
});
