import type { ProjectStatus } from "@repo/cloud-contract";

import { day } from "../day.ts";

type Preview = ProjectStatus["previews"][number];

export const previewData = ({ until, ...preview }: Preview) => ({
  ...preview,
  until: until.toISOString(),
});

export const describePreview = ({ id, address, studio, build, until }: Preview) =>
  [
    `Preview ${id} expires ${day(until)} UTC.`,
    `Build ${build}`,
    `Site   ${address}`,
    `Studio ${studio}`,
    `To end this preview, run \`npx pakshi preview --end ${id}\`.`,
  ].join("\n");
