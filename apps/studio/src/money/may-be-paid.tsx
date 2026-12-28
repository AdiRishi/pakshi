import { NextStep } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { words } from "./payment-words.ts";

/** In the place of asking for money that may be there already. The payment says what is known. */
export function MayBePaid({ payment }: { payment: string }) {
  const text = useWords(words);
  return (
    <NextStep
      title={text.mayBePaid}
      action={{
        label: text.seePayment,
        link: <Link to="/payments/$id" params={{ id: payment }} />,
      }}
    >
      {text.mayBePaidWhy}
    </NextStep>
  );
}
