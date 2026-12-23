import { blocks, collection, number, text } from "@pakshi/content";

export const services = collection({
  publishing: true,
  label: "Services",
  fields: {
    name: text({ label: "Name", required: true }),
    price: number({ label: "Starting price in pounds", required: true }),
    description: text({ label: "Description", multiline: true }),
    estimates: blocks(
      {
        estimate: {
          item: text({ label: "What it covers", required: true }),
          price: number({ label: "Total price in pounds", required: true }),
        },
      },
      { label: "Other estimates staff can issue" },
    ),
  },
  indexes: [["price"]],
});
