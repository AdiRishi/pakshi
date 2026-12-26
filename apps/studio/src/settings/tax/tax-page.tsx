import {
  Empty,
  LinkList,
  Loaded,
  Mark,
  Notice,
  Page,
  Section,
  TextLink,
  useFormat,
} from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { ComponentProps } from "react";

import { Anchor } from "../../components/anchor.tsx";
import { useWords } from "../../i18n/words.ts";
import { NotFound } from "../../shell/not-found.tsx";
import { useBackToSettings } from "../back.tsx";
import { placeId, taxPlacesQuery, type TaxPlace } from "./data.ts";
import { useRateText } from "./rate-text.ts";
import { words } from "./words.ts";

const usualOf = ({ kinds }: TaxPlace) => kinds.find(({ kind }) => kind === null)?.now ?? null;

/** Where the shop collects tax. Mostly that is one place, and then its rates are the page. */
export function TaxSettings() {
  const text = useWords(words);
  const back = useBackToSettings();
  const { rate } = useRateText();
  const query = useQuery(taxPlacesQuery);
  const { issuer, places = [] } = query.data ?? {};
  const [only, ...others] = places;
  if (only && !others.length) return <PlacePage place={only} title={text.title} back={back} />;
  const business = <Link to="/settings/invoices" />;
  return (
    <Page
      title={text.title}
      back={back}
      {...(places.length > 0 && {
        facts: text.prices,
        actions: [{ label: text.changePlaces, link: business }],
      })}
    >
      <Loaded from={query}>
        {() =>
          places.length ? (
            <div className="max-w-3xl">
              <LinkList
                label={text.title}
                rows={places.map((place) => {
                  const usual = usualOf(place);
                  return {
                    id: placeId(place),
                    label: place.name,
                    detail: place.kinds
                      .flatMap(({ kind, title, now }) =>
                        kind !== null && now ? [`${title}: ${rate(now)}`] : [],
                      )
                      .join(". "),
                    end: usual ? rate(usual) : <Mark tone="bad">{text.nobodySaid}</Mark>,
                    link: <Link to="/settings/tax/$place" params={{ place: placeId(place) }} />,
                  };
                })}
              />
            </div>
          ) : (
            <Empty
              title={text.none}
              action={{
                label: issuer === null ? text.writeBusiness : text.choosePlaces,
                link: business,
              }}
            >
              {text.noneWhy}
            </Empty>
          )
        }
      </Loaded>
    </Page>
  );
}

export function useBackToTax() {
  const { title } = useWords(words);
  return { label: title, link: <Link to="/settings/tax" /> };
}

export function OnePlace() {
  const { place: id } = getRouteApi("/studio/settings/tax/$place").useParams();
  const back = useBackToTax();
  const query = useQuery(taxPlacesQuery);
  return (
    <Loaded from={query}>
      {({ places }) => {
        const place = places.find((one) => placeId(one) === id);
        return place ? <PlacePage place={place} title={place.name} back={back} /> : <NotFound />;
      }}
    </Loaded>
  );
}

interface PlacePageProps {
  place: TaxPlace;
  title: string;
  back: ComponentProps<typeof Page>["back"];
}

/** The rates of one place, by the kind of goods. */
function PlacePage({ place, title, back }: PlacePageProps) {
  const text = useWords(words);
  const { day } = useFormat();
  const { rate, standing } = useRateText();
  const params = { place: placeId(place) };
  return (
    <Page
      title={title}
      {...(back && { back })}
      facts={text.prices}
      actions={[
        { label: text.changePlaces, link: <Link to="/settings/invoices" /> },
        {
          label: text.addKind,
          icon: <Plus aria-hidden />,
          link: <Link to="/settings/tax/$place/new" params={params} />,
        },
      ]}
    >
      <div className="grid max-w-3xl gap-8">
        {!usualOf(place) && (
          <Notice tone="bad" title={text.nobodySaid}>
            {text.nothingSold}
          </Notice>
        )}
        {place.country === "CA" && !place.region && <Notice>{text.onlyFederal}</Notice>}
        <Section title={title === place.name ? text.kinds : place.name} description={text.kindsWhy}>
          <LinkList
            label={text.kinds}
            rows={place.kinds.map((one) => ({
              id: one.kind ?? "",
              label: one.title,
              detail: [standing(one), one.kind !== null && text.word(one.kind)]
                .filter(Boolean)
                .join(". "),
              end: one.now ? (
                rate(one.now)
              ) : one.kind === null ? (
                <Mark tone="bad">{text.nobodySaid}</Mark>
              ) : (
                text.likeMost
              ),
              link: (
                <Link
                  to="/settings/tax/$place/rate"
                  params={params}
                  search={one.kind === null ? {} : { kind: one.kind }}
                />
              ),
            }))}
          />
        </Section>
        {place.sources.length > 0 && (
          <Section title={text.sources} description={text.sourcesWhy}>
            <ul className="grid gap-2">
              {place.sources.map(({ title: name, url, checkedOn }) => (
                <li key={url}>
                  <TextLink link={<Anchor href={url} target="_blank" />}>{name}</TextLink>
                  <span className="text-muted-foreground block">
                    {text.checkedOn(day(checkedOn))}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </Page>
  );
}
