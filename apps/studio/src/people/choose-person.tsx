import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useSettled } from "../components/picker.tsx";
import { ChooseOne, type Chosen } from "./choose-one.tsx";
import { nameOfPerson, peopleQuery } from "./data.ts";

interface ChoosePersonProps {
  chosen: Chosen | undefined;
  onChoose: (person: Chosen) => void;
  error?: string | undefined;
}

/** Whom a new record belongs to. */
export function ChoosePerson(props: ChoosePersonProps) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const people = useInfiniteQuery({
    ...peopleQuery(useSettled(search.trim()) || null),
    placeholderData: keepPreviousData,
  });
  const options = {
    data: people.data?.map((person) => ({
      id: person.id,
      // Two people can have the same name.
      title: [...new Set([nameOfPerson(person), person.email])].join(", "),
    })),
    error: people.error,
    isFetching: people.isFetching,
  };
  return (
    <ChooseOne
      {...props}
      label={t("records.account")}
      options={options}
      search={search}
      onSearch={setSearch}
    />
  );
}
