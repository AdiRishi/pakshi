import { site } from "../site";

export const arrived = site.action("tickets", "arrived", {
  label: "They are here",
  needs: "tickets.edit",
  when: { arrived: false },
  async run({ record: { id, name } }) {
    await site.system.data.tickets.update(id, { arrived: true });
    return `Welcome, ${name}.`;
  },
});
