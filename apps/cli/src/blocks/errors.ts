import * as Schema from "effect/Schema";

export class NoBlocksShipped extends Schema.TaggedError<
  NoBlocksShipped,
  { readonly brand: unique symbol }
>("@pakshi/cli/NoBlocksShipped")("NoBlocksShipped", {}) {
  override get message() {
    return "The package `pakshi` isn't installed here, or it is older than its blocks. Run `npm install pakshi@latest`.";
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

export class NoTailwind extends Schema.TaggedError<NoTailwind, { readonly brand: unique symbol }>(
  "@pakshi/cli/NoTailwind",
)("NoTailwind", {}) {
  override get message() {
    return 'Blocks are written with Tailwind CSS, and no stylesheet in src has `@import "tailwindcss"`. Run `npm install tailwindcss @tailwindcss/vite`, add `tailwindcss()` to `plugins` in vite.config.ts, and write that line at the top of the stylesheet. Nothing was copied.';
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
    return `${this.file} can't be read any more. Get it back from an earlier commit. It remembers how the blocks looked when they were copied.`;
  }
}

export class StillMarked extends Schema.TaggedError<StillMarked, { readonly brand: unique symbol }>(
  "@pakshi/cli/StillMarked",
)("StillMarked", { paths: Schema.Array(Schema.String) }) {
  override get message() {
    return `${this.paths.join(" and ")} still has places marked with <<<<<<< from the last update. Decide them first. Nothing was changed.`;
  }
}
