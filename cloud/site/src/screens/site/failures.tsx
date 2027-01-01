import { CopyText, Dialog, Empty, Failed, Loading, Notice, Section, useFormat } from "@repo/ui";
import { useState } from "react";

import { openFailures, openRequest } from "../../pages/failures";
import { useWords } from "../../words";
import { Row, Rows } from "../frame/rows";
import { words } from "./failures-words";
import { useSite } from "./frame";
import { useAsked } from "./use-asked";

/** A new error takes about a minute to get into the log. */
const pause = 30;

type Found = Awaited<ReturnType<typeof openRequest>>;
type LogLine = Extract<Found, { readonly lines: unknown }>["lines"][number];

/** For whoever repairs it. It is in English and UTC, as `pakshi failures` says it. */
const describe = ({ at, by, what, operation, module, kind, place, message, ended }: LogLine) =>
  [
    [at.toISOString(), what, operation, ended].filter((part) => part !== null).join(", "),
    [kind, module && `in ${module}`, place && `at ${place}`].filter(Boolean).join(", "),
    message,
    by === "site" ? "The site's own code" : "Pakshi",
  ]
    .filter(Boolean)
    .join("\n  ");

export function Failures() {
  const { name, live } = useSite();
  const text = useWords(words);
  const { momentInside } = useFormat();
  const [request, setRequest] = useState<string | null>(null);
  const { answer: data, error } = useAsked(() => openFailures({ name }), name, pause);
  if (!data) return error === undefined ? <Loading /> : <Failed error={error} />;
  const { givenUp } = data;
  const inside = (at: Date) => momentInside(at.getTime());
  const often = ({ count, at }: { readonly count: number; readonly at: Date }) =>
    `${text.times(count)}, ${text.last(inside(at))}`;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {givenUp === null && live && (
        <Notice tone="waiting" title={text.stoppedUnknown}>
          {text.stoppedUnknownWhy}
        </Notice>
      )}
      {givenUp !== null && givenUp.length > 0 && (
        <Section title={text.stopped} description={text.stoppedWhy}>
          <Rows>
            {givenUp.map((one) => (
              <Row key={one.what} title={one.what} detail={often(one)} />
            ))}
          </Rows>
        </Section>
      )}
      {"problem" in data ? (
        <Notice tone="bad">{data.problem}</Notice>
      ) : data.failures.length ? (
        <Section title={text.title} description={text.why}>
          <Rows>
            {data.failures.map((one) => {
              const { by, what, operation, module, kind, place, message, request: id } = one;
              const where = [kind, module, place && text.at(place)].filter(Boolean).join(", ");
              return (
                <Row
                  key={`${by} ${what} ${operation} ${where}`}
                  title={operation === null ? what : `${what}: ${operation}`}
                  detail={
                    <>
                      {message !== null && <p className="text-foreground">{message}</p>}
                      {where && <p className="wrap-anywhere">{where}</p>}
                      <p>
                        {by === "site" ? text.bySite : text.byPakshi}. {often(one)}
                      </p>
                    </>
                  }
                  actions={
                    id === null
                      ? []
                      : [{ label: text.show, about: id, onAction: () => setRequest(id) }]
                  }
                />
              );
            })}
          </Rows>
          {data.total > data.failures.reduce((sum, { count }) => sum + count, 0) && (
            <p className="text-muted-foreground mt-3">{text.more(data.total)}</p>
          )}
        </Section>
      ) : live ? (
        <Empty title={text.none}>{text.noneWhy}</Empty>
      ) : (
        <Empty title={text.noRelease}>{text.noReleaseWhy}</Empty>
      )}
      <Dialog
        title={text.request(request ?? "")}
        isOpen={request !== null}
        onOpenChange={() => setRequest(null)}
      >
        {request !== null && <Request request={request} />}
      </Dialog>
    </div>
  );
}

function Request({ request }: { readonly request: string }) {
  const { name } = useSite();
  const text = useWords(words);
  const { answer: data, error } = useAsked(() => openRequest({ name, request }), request);
  if (!data) return error === undefined ? <Loading /> : <Failed error={error} />;
  if ("problem" in data) return <Notice tone="bad">{data.problem}</Notice>;
  if (!data.lines.length) return <p>{text.noLines}</p>;
  return <CopyText text={data.lines.map(describe).join("\n\n")} label={text.copy} />;
}
