import { Stored } from "@repo/fields";
import { contract, hook, operation } from "@repo/module/contract";
import * as Schema from "effect/Schema";

/** Nobody else holds a place: a payment does, until it has arrived. */
const who = { modules: true } as const;

const RecordName = Schema.Struct({ collection: Schema.String, id: Schema.String });
export type RecordName = typeof RecordName.Type;
const Row = Schema.Record(Schema.String, Schema.Json);
const names = Schema.Array(RecordName);

const hold = {
  /** Milliseconds since 1970. */
  until: Schema.Int,
  /** The ID of the account, or else the guest. Only for them, `left` counts the places as free. */
  by: Schema.String,
};

/** A record that nobody has saved yet. Its files are uploaded. */
const ReadyRecord = Schema.Struct({
  ...RecordName.fields,
  version: Schema.String,
  values: Stored,
  /** By field. Another record can have the same, and then Pakshi adds a number. */
  generatedSlugs: Schema.Record(Schema.String, Schema.String),
  accountId: Schema.NullOr(Schema.String),
  paymentId: Schema.String,
  /** The account whose records and files it may name, and no others. `null` if it may name any. */
  namesOnlyOf: Schema.NullOr(Schema.String),
});
export type ReadyRecord = typeof ReadyRecord.Type;

/** The records of a site, for a module that sells them. Whoever changes or finds one of a collection that the site no longer has is refused. */
export const records = contract("records", {
  operations: {
    prepare: operation({
      says: "Checks new records and uploads their files, for `hold`. It saves nothing else.",
      input: {
        records: Schema.Array(
          Schema.Struct({
            ...RecordName.fields,
            /** In wire form, as the site gives them. */
            values: Row,
            /** Whose it is, in a collection with `owned: true`. */
            accountId: Schema.NullOr(Schema.String),
            /** The payment that creates it. */
            paymentId: Schema.String,
          }),
        ),
        /** A visitor chose the values, so they can't name a record or a file of somebody else. */
        areTheirs: Schema.Boolean,
      },
      output: Schema.Array(ReadyRecord),
      who,
      waits: true,
    }),
    hold: operation({
      says: "Keeps the places of new records until a time. No read finds them, and only `left` counts them.",
      input: { records: Schema.Array(ReadyRecord), ...hold },
      output: Schema.Void,
      who,
    }),
    keep: operation({
      says: "Makes held records real, or holds them until another time. It also works after a hold ran out, if their places are still free.",
      input: { records: names, hold: Schema.NullOr(Schema.Struct(hold)) },
      output: Schema.Void,
      who,
    }),
    release: operation({
      says: "Gives held places back. It does nothing to one that ran out, or that is a record by now.",
      input: { records: names },
      output: Schema.Void,
      who,
    }),
    remove: operation({
      says: "Deletes records, with what must go too. Unlike a delete of the site, nothing that points at them stops it.",
      input: { records: names },
      output: Schema.Void,
      who,
    }),
    going_with: operation({
      says: "These records and what would go with them if they were deleted now. A collection that is gone takes nothing along.",
      input: { records: names },
      output: names,
      who,
      reads: true,
    }),
    find: operation({
      says: "Whose a record is, and whether somebody deleted it. `null` if there never was one.",
      input: RecordName.fields,
      output: Schema.NullOr(
        Schema.Struct({
          isDeleted: Schema.Boolean,
          /** Its collection has `owned: true`. */
          isOwned: Schema.Boolean,
          accountId: Schema.NullOr(Schema.String),
        }),
      ),
      who,
      reads: true,
    }),
    describe: operation({
      says: "Records as the site reads them, by collection. Deleted ones are there for 30 days, and a collection that is gone is left out.",
      input: { records: names },
      output: Schema.Record(Schema.String, Schema.Array(Row)),
      who,
      reads: true,
    }),
  },
  hooks: {
    removed: hook({
      says: "These records are gone, whoever deleted them and also with an entry that staff delete. End what you have for them, such as a bill that nobody has to pay any more. It comes last, so refuse only if they have to stay. You can ask for changes of other records here, but nobody can read these any more if they went for ever. A large deletion comes in several parts.",
      input: { records: names },
      output: Schema.Void,
    }),
    needed: hook({
      says: "Until when do you need these records? The site has promised to delete old ones, and that counts from there. Leave out those that you never needed, and answer with a time instead of a refusal, because one refusal stops the whole night. It comes twice, and the second time nobody can wait. Many records come in several parts.",
      input: { records: names },
      output: Schema.Array(
        Schema.Struct({
          ...RecordName.fields,
          /** Milliseconds since 1970. `null` while it has no end, as while somebody pays for it. */
          until: Schema.NullOr(Schema.Int),
        }),
      ),
      reads: true,
    }),
  },
});
