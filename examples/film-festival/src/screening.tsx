import { previewField } from "pakshi/react";

import { halls } from "./festival";
import type { openProgramme } from "./pages";

type Screening = Awaited<ReturnType<typeof openProgramme>>[number];

export function Hall({ name }: { name: string }) {
  return (
    <span className="hall">
      <span className="belay" aria-hidden="true">
        {halls.findIndex((hall) => hall.label === name) + 1}
      </span>
      {name}
    </span>
  );
}

export function Cancellation({ screening }: { screening: Screening }) {
  if (screening.status !== "Cancelled") return null;
  return (
    <p className="cancellation">
      <strong {...previewField(screening, "status")}>Cancelled</strong>{" "}
      {screening.cancellationNote && (
        <span {...previewField(screening, "cancellationNote")}>{screening.cancellationNote}</span>
      )}
    </p>
  );
}
