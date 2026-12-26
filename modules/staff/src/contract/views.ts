import { contract, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** The list that a view belongs to. Whoever may open the list may use and change its views. */
export const ViewedList = Schema.Struct({
  /** Such as "records.list". */
  operation: Schema.String,
  /** For a list of one collection. */
  collection: Schema.NullOr(Schema.String),
});
export type ViewedList = typeof ViewedList.Type;

const about = {
  id: Schema.String,
  name: Schema.String,
  /** Shows beside its name how many there are. Studio asks the list for its `total`. */
  isCounted: Schema.Boolean,
};
const kept = {
  /** What the list takes for it, without `limit`, `cursor` and `total`. */
  asked: Schema.JsonObject,
  /** The same with the columns, as Studio's table keeps them. */
  view: Schema.JsonObject,
};
const View = Schema.Struct({
  ...about,
  asked: Schema.NullOr(kept.asked),
  view: Schema.NullOr(kept.view),
  /**
   * Why it doesn't work any more, such as a filter by a field that is gone or that staff don't see
   * now. It then has no `asked` and no `view`, because without its filter it would show too much.
   * Saving it again repairs it.
   */
  problem: Schema.NullOr(Schema.String),
});

const anyStaff = { staff: { can: "any staff" } } as const;

/** The lists that a team has made for itself out of others. */
export const views = contract("staff", {
  operations: {
    views: operation({
      says: "The views of one list that the team has saved, in the order of their names. One whose filters name something that this person may not see isn't among them.",
      input: { list: ViewedList },
      output: Schema.Array(View),
      who: anyStaff,
      reads: true,
    }),
    save_view: operation({
      says: "Saves a view for the whole team, or replaces the one with this ID.",
      input: { ...about, ...kept, list: ViewedList },
      output: Schema.Void,
      who: anyStaff,
      thing: "view",
    }),
    delete_view: operation({
      says: "Deletes a view for the whole team. What it showed stays.",
      input: { id: Schema.String, list: ViewedList },
      output: Schema.Void,
      who: anyStaff,
      thing: "view",
    }),
  },
});
