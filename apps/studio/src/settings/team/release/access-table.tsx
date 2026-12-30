import clsx from "clsx";
import { Check, Minus, Plus, X } from "lucide-react";
import type { ReactNode } from "react";

import { useWords } from "../../../i18n/words.ts";
import type { Difference, Reach, Right } from "./compare.ts";
import { words } from "./words.ts";

interface AccessTableProps {
  label: string;
  release: number;
  differences: readonly Difference[];
  directoryName: (name: string) => string;
  targetName: (directory: string, id: string) => string;
  roleName: (id: string) => string;
  actionName: (name: string) => string;
}

/** Each right on a line of its own, so that now and then stand beside each other on a phone as well. */
export function AccessTable({
  label,
  release,
  differences,
  directoryName,
  targetName,
  roleName,
  actionName,
}: AccessTableProps) {
  const text = useWords(words);
  const reachName = (reach: Reach): ReactNode => {
    if (reach.kind === "every") return text.every;
    if (reach.kind === "others") return text.others;
    const directory = directoryName(reach.directory);
    if (reach.kind === "all") return text.all(directory);
    return (
      <>
        {text.names(reach.targets.map((id) => targetName(reach.directory, id)))}{" "}
        <span className="text-muted-foreground font-normal">{text.in(directory)}</span>
      </>
    );
  };
  const rightName = (right: Right) =>
    right.isAction ? actionName(right.name) : text.rights[right.name];
  const role = (access: Difference["before"]) =>
    access ? (
      <>
        {roleName(access.role)}
        {access.kind === "site" && (
          <span className="text-muted-foreground block text-xs">{text.onSite}</span>
        )}
      </>
    ) : (
      <span className="text-muted-foreground">{text.noRole}</span>
    );

  return (
    <table
      aria-label={label}
      className="w-full max-w-2xl table-fixed [&_:is(td,th)]:py-1 [&_:is(td,th)]:pe-3 [&_:is(td,th)]:text-start [&_:is(td,th)]:align-top [&_:is(td,th)]:wrap-anywhere"
    >
      <thead className="text-muted-foreground text-xs [&_th]:font-normal">
        <tr>
          <th scope="col" className="w-2/5">
            {text.can}
          </th>
          <th scope="col">{text.now}</th>
          <th scope="col">{text.next(release)}</th>
        </tr>
      </thead>
      {differences.map(({ reach, before, after, rights }) => {
        const shown = rights.filter((right) => right.before || right.after);
        const neither = rights.filter((right) => !right.before && !right.after);
        return (
          <tbody
            key={JSON.stringify(reach)}
            className="border-border border-t [&>tr:first-child>*]:pt-2.5 [&>tr:last-child>*]:pb-2.5"
          >
            <tr>
              <th scope="rowgroup" colSpan={3} className="font-semibold">
                {reachName(reach)}
              </th>
            </tr>
            <tr>
              <th scope="row" className="font-normal">
                {text.role}
              </th>
              <td>{role(before)}</td>
              <td>{role(after)}</td>
            </tr>
            {shown.map((right) => (
              <tr key={`${right.isAction} ${right.name}`}>
                <th scope="row" className="font-normal">
                  {rightName(right)}
                </th>
                <td>
                  {right.before ? (
                    <Held icon={<Check aria-hidden />}>{text.yes}</Held>
                  ) : (
                    <Held icon={<Minus aria-hidden />} tone="none">
                      {text.no}
                    </Held>
                  )}
                </td>
                <td>
                  {right.before && right.after ? (
                    <Held icon={<Check aria-hidden />}>{text.yes}</Held>
                  ) : right.after ? (
                    <Held icon={<Plus aria-hidden />} tone="gained">
                      {text.gained}
                    </Held>
                  ) : (
                    <Held icon={<X aria-hidden />} tone="lost">
                      {text.lost}
                    </Held>
                  )}
                </td>
              </tr>
            ))}
            {neither.length > 0 && (
              <tr>
                <td colSpan={3} className="text-muted-foreground">
                  {text.neither(text.names(neither.map(rightName)))}
                </td>
              </tr>
            )}
          </tbody>
        );
      })}
    </table>
  );
}

interface HeldProps {
  icon: ReactNode;
  tone?: "same" | "none" | "lost" | "gained";
  children: string;
}

const Held = ({ icon, tone = "same", children }: HeldProps) => (
  <span
    className={clsx(
      "inline-flex items-center gap-1.5 [&>svg]:size-3.5 [&>svg]:shrink-0",
      tone === "none" && "text-muted-foreground",
      tone === "lost" && "text-destructive font-semibold",
      tone === "gained" && "text-success font-semibold",
    )}
  >
    {icon}
    {children}
  </span>
);
