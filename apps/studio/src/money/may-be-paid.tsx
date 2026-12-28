import { NextStep } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { words } from "./payment-words.ts";

interface MayBePaidProps {
  /** Says what is known. `null` if only the provider has a payment yet. */
  payment: string | null;
}

/** In the place of asking for money that may be there already. */
export function MayBePaid({ payment }: MayBePaidProps) {
  const text = useWords(words);
  return (
    <NextStep
      title={text.mayBePaid}
      action={
        payment === null
          ? undefined
          : {
              label: text.seePayment,
              link: <Link to="/payments/$id" params={{ id: payment }} />,
            }
      }
    >
      {payment === null ? text.mayBePaidWait : `${text.mayBePaidWait} ${text.mayBePaidSee}`}
    </NextStep>
  );
}
