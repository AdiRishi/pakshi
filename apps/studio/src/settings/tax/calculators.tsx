import {
  Button,
  Failed,
  FormDialog,
  Mark,
  Notice,
  RadioField,
  Section,
  toast,
  useForm,
  useUi,
  type Action,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useCountryName } from "../../shop/countries.ts";
import { tones } from "../connections-page.tsx";
import { words as settingsWords } from "../words.ts";
import { calculatorsInUse, type TaxProviders, taxProvidersQuery } from "./data.ts";
import { words } from "./words.ts";

/** Pakshi has no ID in an answer. No calculator can take this one. */
const pakshi = "pakshi";

/** Names the calculator that works out the tax of a country in place of the shop's own rates. */
export function useCalculatorIn(enabled = true) {
  const text = useWords(words);
  const { data } = useQuery({ ...taxProvidersQuery, enabled });
  const inUse = data ? calculatorsInUse(data) : [];
  return (country: string) => {
    const found = inUse.find(({ countries }) => countries.includes(country));
    return found && (found.calculator?.title ?? text.removedCalculator(found.id));
  };
}

/** What keeps buyers from ordering, or their tax from being right. */
export function CalculatorTroubles() {
  const text = useWords(words);
  const { language, texts } = useUi();
  const countryName = useCountryName();
  const { data, refetch } = useQuery(taxProvidersQuery);
  if (!data) return null;
  const list = new Intl.ListFormat(language);
  const connect: Action = {
    label: text.openConnections,
    link: <Link to="/settings/connections" />,
  };
  const again: Action = {
    label: texts.tryAgain,
    onAction: async () => {
      await refetch({ throwOnError: true });
    },
  };
  return calculatorsInUse(data).map(({ id, calculator, countries, isStuck }) => {
    const state = calculator ? calculator.state : "removed";
    if (state === "ready") return null;
    const names = list.format(countries.map(countryName));
    const title = isStuck ? text.cannotOrder : state === "test" ? text.testTax : text.mayNotOrder;
    return (
      <Notice
        key={id}
        tone={isStuck ? "bad" : "waiting"}
        title={title(names)}
        actions={state === "removed" ? [] : [state === "unclear" ? again : connect]}
      >
        {text.calculatorTroubles[state](calculator?.title ?? id)}
      </Notice>
    );
  });
}

/** Who works out the tax of each country, on a site with something to choose from. */
export function TaxCalculators() {
  const text = useWords(words);
  const { language } = useUi();
  const countryName = useCountryName();
  const { data, error, refetch } = useQuery(taxProvidersQuery);
  if (!data)
    return (
      error && (
        <Failed
          error={error}
          onRetry={async () => {
            await refetch();
          }}
        />
      )
    );
  const { providers, countries } = data;
  const hasChoice = providers.length > 0 || countries.some(({ provider }) => provider !== null);
  if (!hasChoice || !countries.length) return null;
  const { compare } = new Intl.Collator(language);
  const sorted = countries.toSorted((one, other) =>
    compare(countryName(one.country), countryName(other.country)),
  );
  return (
    <Section title={text.calculators} description={text.calculatorsWhy}>
      <ul aria-label={text.calculators} className="border-border divide-border divide-y border-y">
        {sorted.map((one) => (
          <OneCountry key={one.country} {...one} providers={providers} />
        ))}
      </ul>
    </Section>
  );
}

type OneCountryProps = TaxProviders["countries"][number] & Pick<TaxProviders, "providers">;

function OneCountry({ country, provider, registered, providers }: OneCountryProps) {
  const text = useWords(words);
  const { states } = useWords(settingsWords);
  const { texts } = useUi();
  const client = useQueryClient();
  const name = useCountryName()(country);
  const [isChanging, setIsChanging] = useState(false);
  const calculator = providers.find(({ id }) => id === provider);
  const choose = async (chosen: string) => {
    try {
      await api.call("taxes.set_provider", {
        country,
        provider: chosen === pakshi ? null : chosen,
        expected: provider,
      });
    } finally {
      // After a refusal or a lost answer, the form shows what is stored beside the choice.
      await Promise.all(
        [taxProvidersQuery.queryKey, ["pricing.readiness"], ["attention.list"]].map((queryKey) =>
          client.invalidateQueries({ queryKey }),
        ),
      );
    }
  };
  const form = useForm({
    saved: { calculator: provider ?? pakshi },
    check: ({ calculator: chosen }) => ({
      calculator:
        chosen === pakshi || providers.some(({ id }) => id === chosen)
          ? undefined
          : texts.form.missing,
    }),
    save: ({ calculator: chosen }) => choose(chosen),
  });
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="font-medium">{name}</p>
        <p className="text-muted-foreground flex flex-wrap gap-x-3 wrap-anywhere">
          {provider === null
            ? text.pakshi
            : calculator
              ? calculator.title
              : text.removedCalculator(provider)}
          {calculator && calculator.state !== "ready" && (
            <Mark tone={tones[calculator.state]}>{states[calculator.state]}</Mark>
          )}
        </p>
        {!registered && <p className="text-muted-foreground text-pretty">{text.notCollected}</p>}
      </div>
      {registered ? (
        <Button label={text.change} about={name} onAction={() => setIsChanging(true)} />
      ) : (
        <Button
          label={text.usePakshi}
          about={name}
          onAction={async () => {
            await choose(pakshi);
            toast.success(text.calculatorSaved(name));
          }}
        />
      )}
      <FormDialog
        form={form}
        isOpen={isChanging}
        onOpenChange={setIsChanging}
        title={text.calculatorIn(name)}
        description={text.calculatorInWhy}
        submit={text.saveCalculator}
        done={text.calculatorSaved(name)}
      >
        <RadioField
          label={text.whoWorksItOut}
          choices={[
            { value: pakshi, label: text.pakshi, hint: text.pakshiHint },
            ...providers.map(({ id, title, state }) => ({
              value: id,
              label: title,
              ...(state !== "ready" && { hint: text.calculatorHints[state] }),
            })),
          ]}
          {...form.field("calculator")}
          onChange={(chosen) => chosen && form.change("calculator", chosen)}
        />
      </FormDialog>
    </li>
  );
}
