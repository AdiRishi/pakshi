import type { StillOpen } from "../../people/list";
import { useWords } from "../../words";
import { words } from "./words";

/** Each thing that a removal still has to do, as a line. */
export function useOpenPoints() {
  const { open } = useWords(words);
  return ({ account, deployments, previews, studios }: StillOpen) => [
    ...(account ? [open.account] : []),
    ...(deployments ? [open.deployment] : []),
    ...previews.map(open.preview),
    ...studios.map(({ name, isAskedLater }) =>
      isAskedLater ? open.studioLater(name) : open.studio(name),
    ),
  ];
}
