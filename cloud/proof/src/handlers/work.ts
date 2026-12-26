import { field } from "pakshi";

import { site } from "../site";

site.job("every-minute", {
  cron: "* * * * *",
  async run() {
    await site.system.data.bookings.upsert({ name: "by the clock" }, {});
  },
});

export const longWait = site.workflow("long-wait", {
  input: { name: field.text() },
  async run({ input, step }) {
    await step.do("first", () =>
      site.system.data.bookings.create({ name: `${input.name}, first` }),
    );
    await step.sleep("long enough to be put away", "5 minutes");
    await step.do("second", () =>
      site.system.data.bookings.create({ name: `${input.name}, second` }),
    );
  },
});

export const twoSteps = site.workflow("two-steps", {
  input: { name: field.text() },
  async run({ input, step }) {
    await step.do("first", () =>
      site.system.data.bookings.create({ name: `${input.name}, first` }),
    );
    await step.sleep("a moment", new Date(Date.now() + 2000));
    await step.do("second", () =>
      site.system.data.bookings.create({ name: `${input.name}, second` }),
    );
  },
});
