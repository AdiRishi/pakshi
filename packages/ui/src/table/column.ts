import type { ReactElement, ReactNode } from "react";

export interface ColumnBase {
  /** What the view and the server call it. */
  readonly name: string;
  readonly label: string;
  readonly isSortable?: boolean;
}

export interface Column<Row> extends ColumnBase {
  readonly cell: (row: Row) => ReactNode;
  /** Numbers stand under each other from the right. */
  readonly isNumber?: boolean;
  /** A long text, which takes the room that is left and is cut off there. */
  readonly isText?: boolean;
  /**
   * Where it stands on a phone: beside the title, below it, or not at all. Those that a phone
   * doesn't show are also the first to go where a table doesn't fit, until somebody chooses the
   * columns.
   */
  readonly onPhone?: "beside" | "below" | "hidden";
  /** Shows only when somebody asks for it. */
  readonly isExtra?: boolean;
}

/** The first column. It says what a row is, and leads to its page. */
export interface TitleColumn<Row> extends ColumnBase {
  readonly textOf: (row: Row) => string;
  /** What else tells it from others with this name, for somebody who hears which one they tick. */
  readonly saysMore?: (row: Row) => string;
  readonly linkTo?: (row: Row) => ReactElement;
  /** How many others a row is inside of, for a list whose rows follow the one that they belong to. */
  readonly depthOf?: ((row: Row) => number) | undefined;
  /** The address of a small picture. */
  readonly pictureOf?: (row: Row) => string | undefined;
}
