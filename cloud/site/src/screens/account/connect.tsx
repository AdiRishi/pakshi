import { Button, Empty } from "@repo/ui";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { connect } from "../../pages/frame";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Page } from "../frame/page";
import { orSay } from "../use-do";
import { words } from "./words";

const route = getRouteApi("/_app/connect");

export function Connect() {
  const text = useWords(words);
  const search = route.useSearch();
  const { email } = useMe();
  const { run, value: code } = useAction(connect);
  if (!search.request)
    return (
      <Page title={text.incomplete}>
        <Empty title={text.incompleteWhy} />
      </Page>
    );
  if (code)
    return (
      <Page title={text.code(search.computer)}>
        <p className="font-mono text-2xl font-semibold tracking-widest">
          <output>{code}</output>
        </p>
        <p className="mt-6 max-w-prose">{text.codeWhy}</p>
      </Page>
    );
  return (
    <Page title={text.connect(search.computer)}>
      <div className="grid max-w-prose gap-4">
        <p>{text.connectAs(email)}</p>
        <ul className="grid list-disc gap-1.5 ps-5">
          {text.can.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="text-muted-foreground">{text.onlyYou}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            label={text.allow}
            variant="solid"
            onAction={async () => {
              await orSay(run)(search);
            }}
          />
          <Button label={text.no} link={<Link to="/sites" />} />
        </div>
      </div>
    </Page>
  );
}
