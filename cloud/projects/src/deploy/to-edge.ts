import type { entrypoints } from "@repo/cloud-edge/names";
import * as Effect from "effect/Effect";

import { Platform, type Project } from "../platform.ts";

type Entrypoint = (typeof entrypoints)[keyof typeof entrypoints];

/** Makes the bindings through which a project's Workers reach each other. */
export const edgeOf = ({ name }: Project) =>
  Effect.map(
    Platform,
    ({ edge }) =>
      (
        entrypoint: Entrypoint,
        props: {
          readonly release?: number;
          readonly folder?: string;
          readonly previewOf?: string;
        } = {},
      ) =>
        ({
          type: "service",
          service: edge,
          entrypoint,
          props: { project: name, ...props },
        }) as const,
  );
