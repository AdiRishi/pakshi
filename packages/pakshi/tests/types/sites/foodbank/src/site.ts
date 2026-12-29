import { defineSite, field, records } from "pakshi";

export const site = defineSite({
  name: "Eastgate Food Bank",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "office@eastgate.example" },
  data: {
    referrals: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: {
        family: field.text({ label: "Family name" }),
        people: field.number({ min: 1, max: 20 }),
        needs: field.text({ optional: true, multiline: true, label: "Allergies and other needs" }),
        status: field.select({
          options: ["waiting", "packed", "collected"],
          default: "waiting",
          staff: "read",
        }),
      },
      indexes: [["accountId", "createdAt"], "status"],
      todo: { status: "waiting" },
    }),
    lots: records({
      fields: { name: field.text(), left: field.number({ min: 0 }) },
      unique: ["name"],
    }),
    parcels: records({
      fields: {
        referralId: field.reference({ to: "referrals", whenDeleted: "delete" }),
        items: field.list({
          fields: { stockId: field.reference({ to: "lots" }), quantity: field.number({ min: 1 }) },
        }),
        packed: field.boolean({ staff: "read" }),
      },
      unique: ["referralId"],
      todo: { packed: false },
    }),
  },
  events: { "parcel.collected": { referralId: field.text() } },
  accounts: {
    join: "invited",
    fields: {
      school: field.text(),
      tier: field.text({ visitor: "read" }),
      userId: field.number({ optional: true }),
    },
  },
});
