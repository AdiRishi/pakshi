import { execFile } from "node:child_process";
import { promisify } from "node:util";

export default async function seed({ site, staff, importFolder }) {
  await promisify(execFile)(process.execPath, ["tools/convert-archive.ts"]);
  await importFolder("authors", "archive/import/authors", { publish: true });
  await importFolder("authors", "edition/authors", { publish: true });
  await importFolder("topics", "edition/topics", { publish: true });
  await importFolder("stories", "archive/import/stories", { publish: true });
  await importFolder("stories", "edition/stories", { publish: true });
  await importFolder("front", "edition/front", { publish: true });

  const { languages } = await staff.call("content.open", { collection: "front", id: "front" });
  const alert = { collection: "alert", id: "alert" };
  const french = await staff.call("content.save_draft", {
    ...alert,
    language: "fr",
    values: {
      shown: true,
      storyId: languages[0].values.leadId,
      text: "Port-Louis donne la priorité aux navires chargés de médicaments et de produits frais",
    },
    seo: null,
    revision: null,
  });
  await staff.call("content.save_draft", {
    ...alert,
    language: "en",
    values: { text: "Port Louis gives priority to ships carrying medicine and fresh food" },
    seo: null,
    revision: french.revision,
  });

  const editor = await staff.call("staff.invite", { role: "editor", email: "anais@example.com" });

  return {
    title: "La Vigie",
    steps: [
      `Open ${new URL("/en", site)} and find the lead story about nineteen ships waiting outside Port Louis.`,
      'In Studio, open "Ligne rouge". Choose "Show English too" to review both versions.',
      'Press "Publish". Check English alongside French, then press "Publish" again.',
      "Refresh the English front page. Follow the new red alert to the port story.",
      `Check that the alert at ${new URL("/fr", site)} is in French.`,
      `Join as editor in a private window. Studio opens on the articles. ${editor.url}`,
    ],
  };
}
