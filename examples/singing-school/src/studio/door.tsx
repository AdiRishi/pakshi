import type { StudioPage } from "pakshi/studio";
import { useEffect, useRef, useState } from "react";

export default {
  label: { en: "At the door", fr: "À l’entrée" },
  needs: ["tickets.read", "concerts.read"],
  component({ ui, language, useList, openRecord, returnedFrom }) {
    const fr = language === "fr";
    const filters = returnedFrom?.filters;
    const [chosen, choose] = useState<string | null>(filters?.["concertId"] ?? null);
    const [search, find] = useState(filters?.["search"] ?? "");
    const [cursor, turn] = useState<string | null>(filters?.["cursor"] ?? null);
    const concerts = useList("concerts", { orderBy: [["starts", "desc"]] });
    const concertId = chosen ?? concerts.data?.items[0]?.id ?? "";
    const where = { concertId };
    const enabled = concertId !== "";
    const sold = useList("tickets", { enabled, where, total: true, limit: 1 });
    const here = useList("tickets", {
      enabled,
      where: { ...where, arrived: true },
      total: true,
      limit: 1,
    });
    const tickets = useList("tickets", {
      enabled,
      where,
      cursor,
      search,
      orderBy: [["name", "asc"]],
    });
    const { number } = ui.useFormat();
    const ticket = useRef<HTMLButtonElement>(null);
    const waiting = useRef(returnedFrom !== undefined);
    useEffect(() => {
      if (!waiting.current || !concerts.data || !tickets.data) return;
      waiting.current = false;
      if (document.activeElement === document.body) ticket.current?.focus();
    }, [concerts.data, tickets.data]);

    return (
      <ui.Loaded from={concerts}>
        {({ items }) =>
          items.length ? (
            <>
              <ui.SelectField
                label="Concert"
                choices={items.map(({ title, id }) => ({ label: title, value: id }))}
                value={concertId}
                onChange={(id) => {
                  choose(id);
                  turn(null);
                }}
              />
              <ui.Figures>
                <ui.Figure
                  label={fr ? "Billets vendus" : "Tickets sold"}
                  value={sold.data?.total == null ? "…" : number(sold.data.total)}
                />
                <ui.Figure
                  label={fr ? "Dans la salle" : "In the hall"}
                  value={here.data?.total == null ? "…" : number(here.data.total)}
                />
              </ui.Figures>
              <ui.TextField
                label={fr ? "Nom ou e-mail" : "Name or email"}
                value={search}
                onChange={(value) => {
                  find(value);
                  turn(null);
                }}
              />
              <ui.Loaded from={tickets}>
                {({ items: guests, nextCursor }) => (
                  <>
                    {guests.length ? (
                      <ui.LinkList
                        label={fr ? "Billets" : "Tickets"}
                        rows={guests.map(({ id, values }) => ({
                          id,
                          label: values.name ?? "",
                          detail: values.email,
                          link: (
                            <button
                              type="button"
                              aria-label={values.name}
                              ref={id === returnedFrom?.id ? ticket : undefined}
                              onClick={() =>
                                openRecord("tickets", id, {
                                  concertId,
                                  search,
                                  ...(cursor && { cursor }),
                                })
                              }
                            />
                          ),
                          end: values.arrived ? (
                            <ui.Mark tone="good">{fr ? "Présent" : "Here"}</ui.Mark>
                          ) : (
                            <ui.Mark tone="waiting">{fr ? "Attendu" : "Expected"}</ui.Mark>
                          ),
                        }))}
                      />
                    ) : (
                      <ui.Empty title={fr ? "Aucun billet trouvé" : "No tickets found"} />
                    )}
                    {nextCursor && (
                      <ui.Button label={fr ? "Suite" : "Next"} onAction={() => turn(nextCursor)} />
                    )}
                  </>
                )}
              </ui.Loaded>
              {cursor && (
                <ui.Button label={fr ? "Début" : "First page"} onAction={() => turn(null)} />
              )}
            </>
          ) : (
            <ui.Empty title={fr ? "Aucun concert prévu" : "No concerts planned"} />
          )
        }
      </ui.Loaded>
    );
  },
} satisfies StudioPage;
