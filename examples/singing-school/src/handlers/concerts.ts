import { site } from "../site";

site.action("tickets", "arrived", {
  label: "They are here",
  when: { arrived: false },
  async run({ record: { id, name } }) {
    await site.data.tickets.update(id, { arrived: true });
    return `Welcome, ${name}.`;
  },
});
