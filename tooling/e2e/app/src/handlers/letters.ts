import { site } from "../site";

/** The answers of the form go where the app's queue puts its letters. */
site.on("form.submitted", {
  name: "Keep it as a letter",
  run: async ({ record }) => {
    await site.system.data.letters.create({ text: record.text });
  },
});
