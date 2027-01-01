import { readSecrets } from "../../pages/settings";
import { useWords } from "../../words";
import { useSite } from "./frame";
import { words } from "./settings-words";
import { useAsked } from "./use-asked";

/** The names of a site's secrets, and those that its last build still needs. */
export function useSecrets(changes = 0) {
  const { name, refused, permissions } = useSite();
  const { secretsNotRead } = useWords(words);
  const canRead = permissions.includes("secrets.read");
  const { answer, error } = useAsked(
    () => readSecrets({ name }),
    canRead ? `${refused?.build} ${changes}` : null,
  );
  if (!canRead) return null;
  return error === undefined ? answer : { problem: secretsNotRead };
}
