import { collection, list, text } from "pakshi";

/** Which stops of a recording each listener has reached. */
export const journals = collection({
  label: "Walk journals",
  fields: {
    listener: text({ label: "Account", required: true, readOnly: true }),
    walk: text({ label: "Walk", required: true, readOnly: true }),
    visitedStops: list(text(), { label: "Stops visited" }),
  },
  unique: [["listener", "walk"]],
});
