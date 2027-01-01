import * as Schema from "effect/Schema";

export class NoBlocksShipped extends Schema.TaggedError<
  NoBlocksShipped,
  { readonly brand: unique symbol }
>("@pakshi/cli/NoBlocksShipped")("NoBlocksShipped", {}) {
  override get message() {
    return "The package `pakshi` isn't installed here, or it is older than its blocks. Run `npm install`, or `npm install pakshi@latest` for a newer one.";
  }
}

export class PakshiIsOlder extends Schema.TaggedError<
  PakshiIsOlder,
  { readonly brand: unique symbol }
>("@pakshi/cli/PakshiIsOlder")("PakshiIsOlder", {
  installed: Schema.String,
  needed: Schema.String,
}) {
  override get message() {
    return `The blocks of this site come from pakshi ${this.needed}, and this computer has ${this.installed}. Run \`npm install\` first. Nothing was changed.`;
  }
}

export class UnknownBlock extends Schema.TaggedError<
  UnknownBlock,
  { readonly brand: unique symbol }
>("@pakshi/cli/UnknownBlock")("UnknownBlock", {
  block: Schema.String,
  known: Schema.Array(Schema.String),
}) {
  override get message() {
    return `There is no block "${this.block}". There are: ${this.known.join(", ")}.`;
  }
}

export class NoStylesheet extends Schema.TaggedError<
  NoStylesheet,
  { readonly brand: unique symbol }
>("@pakshi/cli/NoStylesheet")("NoStylesheet", {}) {
  override get message() {
    return 'This site has no stylesheet in src yet, and a block needs one. Make src/styles.css, even an empty one. Link it in src/routes/__root.tsx with `import css from "../styles.css?url"` and `head: () => ({ links: [{ rel: "stylesheet", href: css }] })`. Then run this again. Nothing was copied.';
  }
}

export class InTheWay extends Schema.TaggedError<InTheWay, { readonly brand: unique symbol }>(
  "@pakshi/cli/InTheWay",
)("InTheWay", { paths: Schema.Array(Schema.String) }) {
  override get message() {
    return `There is something else already in ${this.paths.join(" and ")}. Move or rename it, and try again. Nothing was copied.`;
  }
}

export class NotReadable extends Schema.TaggedError<NotReadable, { readonly brand: unique symbol }>(
  "@pakshi/cli/NotReadable",
)("NotReadable", { file: Schema.String }) {
  override get message() {
    return `${this.file} can't be read. If Git marked a conflict, keep the blocks and file entries for everything still in the site. For each conflicting path, use the entry from the same commit as the file you kept. Otherwise restore the last readable copy that matches your files. Then run \`npx pakshi update\`. Nothing was changed.`;
  }
}

export class StillMarked extends Schema.TaggedError<StillMarked, { readonly brand: unique symbol }>(
  "@pakshi/cli/StillMarked",
)("StillMarked", { paths: Schema.Array(Schema.String) }) {
  override get message() {
    return `${this.paths.join(" and ")} still has places marked with <<<<<<<. Decide them first. Nothing was changed.`;
  }
}
