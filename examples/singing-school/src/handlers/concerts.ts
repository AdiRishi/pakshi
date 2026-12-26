import { site } from "../site";

site.studio.button("tickets", "arrived", {
  label: "They are here",
  needs: "tickets.edit",
  when: { arrived: false },
  async run({ record: { id, name } }) {
    await site.system.data.tickets.update(id, { arrived: true });
    return `Welcome, ${name}.`;
  },
});
