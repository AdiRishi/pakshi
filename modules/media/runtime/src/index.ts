import { Media } from "@pakshi/media-service";
import {
  defineModule,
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
  MediaId,
  MediaIds,
  MediaPage,
  MediaQuery,
  MediaSize,
  MediaUpdate,
  MediaUpdated,
  MediaView,
} from "@repo/media-contract";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Library, openLibrary } from "./library.js";
import { migrations } from "./tables.js";
import { readUpload } from "./upload.js";

const browse = ["browse", "manage"] as const;
const isId = Schema.is(MediaId);
const isSize = Schema.is(MediaSize);
const decodeFile = Schema.decodeUnknownOption(
  Schema.Struct({ id: MediaId, size: Schema.Union([MediaSize, Schema.Literal("original")]) }),
  { onExcessProperty: "error" },
);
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
      label: { en: "See images", fr: "Voir les images" },
      help: {
        en: "Look through the image library. Editing content includes this.",
        fr: "Parcourir la bibliothèque d'images. La modification du contenu l'inclut.",
      },
    },
    manage: {
      label: { en: "Manage images", fr: "Gérer les images" },
      help: {
        en: "Upload images, describe them and archive them.",
        fr: "Importer, décrire et archiver des images.",
      },
    },
    delete: {
      label: { en: "Delete images", fr: "Supprimer les images" },
      help: {
        en: "Delete an image that nothing uses for good, as when someone asks to have their photo removed.",
        fr: "Supprimer définitivement une image inutilisée, par exemple quand une personne demande le retrait de sa photo.",
      },
      needs: "manage",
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
    /** `/<id>/<size>` */
    const http: RequestHandler = (request) => {
      const [, id, size, ...rest] = new URL(request.url).pathname.split("/");
      return isId(id) && isSize(size) && !rest.length
        ? library.read(request, id, size)
        : Effect.succeed(notFound());
    };
    return {
      site: { getMany: operation(MediaIds, Schema.Array(MediaView), library.getMany) },
      http,
      schedules: [
        {
          name: "discard-unfinished-uploads",
          cron: "17 * * * *",
          timeZone: "UTC",
          run: library.discardUnfinished,
        },
      ],
      studio: [screen("/images", { label: "Images", icon: "images", permission: browse })],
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
      },
      staffHttp: {
        /** A multipart form with `original`, `folder` and `alt`. Answers with `MediaUploaded`. */
        upload: staffRequest({
          permission: "manage",
          run: Effect.fnUntraced(function* (request) {
            const upload = yield* readUpload(request);
            return upload instanceof Response
              ? upload
              : Response.json(yield* library.upload(upload));
          }),
        }),
        /** `?id=…&size=original` */
        file: staffRequest({
          permission: browse,
          run: (request) =>
            Option.match(decodeFile(Object.fromEntries(new URL(request.url).searchParams)), {
              onNone: () => Effect.succeed(notFound()),
              onSome: ({ id, size }) => library.file(request, id, size),
            }),
        }),
      },
    };
  }),
});
