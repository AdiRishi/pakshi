import { useEffect, useState } from "react";

import { readSecrets } from "../../pages/settings";
import { useWords } from "../../words";
import { useSite } from "./frame";
import { words } from "./settings-words";

/**
 * The names of a site's secrets, and those that its last build still needs. The platform is asked for
 * them, and only so often. `useQuery` would ask with each refresh of the page.
 */
export function useSecrets(changes = 0) {
  const { name, refused } = useSite();
  const { secretsNotRead } = useWords(words);
  const [data, setData] = useState<Awaited<ReturnType<typeof readSecrets>>>();
  useEffect(() => {
    let isOver = false;
    readSecrets({ name }).then(
      (found) => !isOver && setData(found),
      () => !isOver && setData({ problem: secretsNotRead }),
    );
    return () => {
      isOver = true;
    };
  }, [name, refused?.build, changes, secretsNotRead]);
  return data;
}
