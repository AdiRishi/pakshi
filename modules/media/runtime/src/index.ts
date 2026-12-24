import { Media } from "@pakshi/media-service";
import {
  defineModule,
  InvalidInput,
  operation,
  screen,
  staffOperation,
  staffRequest,
  type RequestHandler,
} from "@pakshi/runtime";
import {
  MediaAsset,
  MediaDelete,
  MediaDeleted,
  MediaFinish,
  MediaId,
  MediaIds,
  MediaPage,
  MediaQuery,
  MediaSize,
  MediaStarted,
  MediaUpdate,
  MediaUpdated,
  MediaUpload,
  MediaUploaded,
  MediaView,
} from "@repo/media-contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Library, openLibrary } from "./library.js";
import { migrations } from "./tables.js";
import { openUploads, readPart } from "./upload.js";

const browse = ["browse", "manage"] as const;
const file = {
  id: MediaId,
  size: Schema.Union([MediaSize, Schema.Literal("original")]),
};
const isFile = Schema.is(Schema.Struct(file));
const decodeFile = Schema.decodeUnknownOption(
  Schema.Struct({ ...file, download: Schema.optionalKey(Schema.String) }),
  { onExcessProperty: "error" },
);
const decodePart = Schema.decodeUnknownOption(
  Schema.Struct({
    id: MediaId,
    part: Schema.NumberFromString.check(
      Schema.isInt(),
      Schema.isBetween({ minimum: 1, maximum: 10_000 }),
    ),
  }),
  { onExcessProperty: "error" },
);
const queryOf = (request: Request) => Object.fromEntries(new URL(request.url).searchParams);
const notFound = () => new Response("Not found", { status: 404 });

export default defineModule({
  name: "media",
  options: Schema.Struct({}),
  provides: [Library, Media],
  migrations,
  requiredFiles: `SELECT id || '/original' FROM media_assets WHERE status = 'ready'
    UNION ALL SELECT media_assets.id || '/' || (copy.value ->> 'size')
    FROM media_assets, json_each(variants) AS copy WHERE status = 'ready'`,
  permissions: {
    browse: {
      label: { en: "See files", fr: "Voir les fichiers" },
      help: {
        en: "Look through the images and other files. Editing content includes this.",
        fr: "Parcourir les images et les autres fichiers. La modification du contenu l'inclut.",
      },
    },
    manage: {
      label: { en: "Manage files", fr: "Gérer les fichiers" },
      help: {
        en: "Upload images and other files, describe them and archive them.",
        fr: "Importer, décrire et archiver des images et d'autres fichiers.",
      },
    },
    delete: {
      label: { en: "Delete files", fr: "Supprimer les fichiers" },
      help: {
        en: "Delete a file that nothing uses for good, as when someone asks to have their photo removed.",
        fr: "Supprimer définitivement un fichier inutilisé, par exemple quand une personne demande le retrait de sa photo.",
      },
      needs: "manage",
    },
    private: {
      label: { en: "See private files", fr: "Voir les fichiers privés" },
      help: {
        en: "Also open the files that visitors never get by themselves, such as paid recordings or a patient's documents.",
        fr: "Ouvrir aussi les fichiers que les visiteurs n'obtiennent jamais seuls, comme les enregistrements payants ou les documents d'un patient.",
      },
      needs: "browse",
    },
  },
  layer: () =>
    Layer.effect(
      Media,
      Effect.map(Library, ({ missing, present, preview, uses }) => ({
        missing,
        present,
        preview,
        uses,
      })),
    ).pipe(Layer.provideMerge(Layer.effect(Library, openLibrary))),
  make: Effect.fnUntraced(function* () {
    const library = yield* Library;
    const uploads = yield* openUploads;
    /** `/public/<id>/<size>`, or `/private/…` once the site has decided who may have the file. */
    const http: RequestHandler = (request) => {
      const [, access, id, size, ...rest] = new URL(request.url).pathname.split("/");
      const wanted = { id, size };
      if (rest.length || !isFile(wanted)) return Effect.succeed(notFound());
      if (access === "public") return library.read(request, wanted.id, wanted.size);
      if (access === "private") return library.readPrivate(request, wanted.id, wanted.size);
      return Effect.succeed(notFound());
    };
    return {
      site: {
        getMany: operation(MediaIds, Schema.Array(MediaView), library.getMany),
        getManyPrivate: operation(MediaIds, Schema.Array(MediaView), library.getManyPrivate),
      },
      http,
      schedules: [
        {
          name: "discard-unfinished-uploads",
          cron: "17 * * * *",
          timeZone: "UTC",
          run: library.discardUnfinished,
        },
      ],
      studio: [
        screen("/files", {
          label: { en: "Files", fr: "Fichiers" },
          icon: "images",
          permission: browse,
        }),
      ],
      staff: {
        list: staffOperation({
          permission: browse,
          input: MediaQuery,
          output: MediaPage,
          run: library.list,
        }),
        get: staffOperation({
          permission: browse,
          input: Schema.Struct({ id: Schema.String }),
          output: Schema.NullOr(MediaAsset),
          run: ({ id }) => library.get(id),
        }),
        update: staffOperation({
          permission: "manage",
          input: MediaUpdate,
          output: MediaUpdated,
          run: library.update,
        }),
        delete: staffOperation({
          permission: "delete",
          input: MediaDelete,
          output: MediaDeleted,
          run: library.remove,
        }),
        start: staffOperation({
          permission: "manage",
          input: MediaUpload,
          output: MediaStarted,
          run: uploads.start,
        }),
        finish: staffOperation({
          permission: "manage",
          input: MediaFinish,
          output: MediaUploaded,
          run: uploads.finish,
        }),
      },
      staffHttp: {
        /** `?id=…&part=1`, with the bytes as the body. Answers with the tag that `finish` needs. */
        part: staffRequest({
          permission: "manage",
          run: Effect.fnUntraced(function* (request) {
            const { id, part } = yield* Effect.mapError(
              Effect.fromOption(decodePart(queryOf(request))),
              () => new InvalidInput({ message: "Send the id and the number of the part." }),
            );
            const body = yield* readPart(request);
            return Response.json({ tag: yield* uploads.put(id, part, body) });
          }),
        }),
        /** `?id=…&size=original`, and `&download=` to save the file. */
        file: staffRequest({
          permission: browse,
          run: (request) =>
            Option.match(decodeFile(queryOf(request)), {
              onNone: () => Effect.succeed(notFound()),
              onSome: ({ id, size }) => library.file(request, id, size),
            }),
        }),
      },
    };
  }),
});
