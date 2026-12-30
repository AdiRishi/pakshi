import { Facts, FormDialog, useForm, useFormat } from "@repo/ui";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { goBack, openSite } from "../../pages/site";
import { useWords } from "../../words";
import { refusedForm, SaysNo } from "../use-do";
import { useSite } from "./frame";
import { words } from "./words";

interface Target {
  readonly number: number;
  readonly build: string;
  /** When visitors got it, if that is known here. */
  readonly at?: Date;
}
type Site = Awaited<ReturnType<typeof openSite>>;

/**
 * Asks before visitors get an earlier release again. What is live is read once, right then. So nobody
 * replaces a release that came online while they read.
 */
export function useRollBack() {
  const { name, permissions } = useSite();
  const text = useWords(words);
  const [review, setReview] = useState<{ readonly site: Site; readonly to: Target } | null>(null);
  return {
    open: async (to: Target) => {
      const site = await openSite({ name });
      if (site.working !== null) throw new SaysNo(text.busy(name));
      setReview({ site, to });
    },
    dialog: permissions.includes("releases.rollback") && review && (
      <RollBack {...review} onClose={() => setReview(null)} />
    ),
  };
}

function RollBack({
  site: { name, live, address },
  to,
  onClose,
}: {
  readonly site: Site;
  readonly to: Target;
  readonly onClose: () => void;
}) {
  const text = useWords(words);
  const { moment } = useFormat();
  const { run } = useAction(goBack);
  const form = useForm({
    saved: {},
    save: async () => {
      const answer = await run({ name, release: to.number, replaces: live?.release ?? null });
      return answer.ok ? onClose() : refusedForm(answer);
    },
  });
  const describe = ({ number, build, at }: Target) =>
    [text.release(number), build.slice(0, 8), ...(at ? [moment(at.getTime())] : [])].join(", ");
  return (
    <FormDialog
      form={form}
      title={text.backAsk(to.number)}
      submit={text.backTo(to.number)}
      isWide
      isOpen
      onOpenChange={onClose}
      needsPerson={{ kind: "publish", consequence: text.backWhy }}
    >
      <Facts
        items={[
          [text.address, new URL(address).host],
          [text.live, live && describe({ number: live.release, build: live.build })],
          [text.goesBackTo, describe(to)],
          [text.dataLabel, text.dataStays],
          [text.ifUnsafe, text.ifUnsafeWhy],
        ]}
      />
    </FormDialog>
  );
}
