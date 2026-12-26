import type { Answer } from "../output.ts";

export const nothingCopied: Answer = {
  text: "This site has copied no blocks, because there is no pakshi.blocks.json. If it has some in src/blocks, get that file back from an earlier commit. `npx pakshi add` lists the blocks.",
  data: { hasRecord: false },
};
