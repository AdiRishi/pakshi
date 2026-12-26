import { TextLink } from "@repo/ui";
import { Link } from "@tanstack/react-router";

import { Anchor } from "../components/anchor.tsx";
import { useWords } from "../i18n/words.ts";
import { useCan } from "../shell/me.ts";
import type { Payment } from "./data.ts";
import { useBuyerName } from "./names.ts";
import { words } from "./words.ts";

/** Who paid, with a way to their page and to everything that they paid. */
export function Buyer({ buyer, accountId }: Pick<Payment, "buyer" | "accountId">) {
  const text = useWords(words);
  const nameOf = useBuyerName();
  const seesPeople = useCan()("people.read");
  const { name, email } = buyer;
  const person = name || email;
  return (
    <span className="grid justify-items-start gap-0.5">
      {accountId !== null && seesPeople ? (
        <TextLink link={<Link to="/people/$id" params={{ id: accountId }} />}>
          {nameOf(buyer)}
        </TextLink>
      ) : (
        nameOf(buyer)
      )}
      {name && email && <TextLink link={<Anchor href={`mailto:${email}`} />}>{email}</TextLink>}
      {person && (
        <TextLink link={<Link to="/payments" search={{ q: email ?? person }} />}>
          {text.allOf(person)}
        </TextLink>
      )}
    </span>
  );
}
