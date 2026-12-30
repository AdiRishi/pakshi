import { CopyText, Dialog, FormDialog, Section, TextField, useForm, useFormat } from "@repo/ui";
import { getRouteApi } from "@tanstack/react-router";
import { KeyRound } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { addDeployKey, stopKey } from "../../pages/settings";
import { useWords } from "../../words";
import { useMe } from "../frame/frame";
import { Row, Rows } from "../frame/rows";
import { orSay } from "../use-do";
import { useSite } from "./frame";
import { words } from "./settings-words";

const route = getRouteApi("/_app/sites/$name/keys");

export function Keys() {
  const { address } = useMe();
  const { name, canManage, canChange } = useSite();
  const keys = route.useLoaderData();
  const text = useWords(words);
  const { momentInside } = useFormat();
  const making = useAction(addDeployKey);
  const ending = useAction(stopKey);
  const [isMaking, setIsMaking] = useState(false);
  const [made, setMade] = useState<string>();
  const form = useForm({
    saved: { keyName: "" },
    required: ["keyName"],
    save: async ({ keyName }) => {
      setMade(await orSay(making.run)({ name, keyName }));
      setIsMaking(false);
    },
  });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Section
        title={text.keys}
        description={text.keysWhy}
        action={
          canManage && canChange
            ? { label: text.newKey, onAction: () => setIsMaking(true) }
            : undefined
        }
      >
        {keys.length ? (
          <Rows label={text.keys}>
            {keys.map(({ id, name: keyName, madeBy, usedAt }) => (
              <Row
                key={id}
                icon={<KeyRound />}
                title={keyName}
                detail={madeBy === null ? text.keyDead : text.madeBy(madeBy)}
                end={usedAt ? text.usedAt(momentInside(usedAt.getTime())) : text.neverUsed}
                state={madeBy === null ? { tone: "bad", label: text.keyEnded } : undefined}
                actions={
                  canManage
                    ? [
                        {
                          label: text.endKey,
                          about: keyName,
                          onAction: async () => {
                            await orSay(ending.run)({ name, id });
                          },
                          asks: {
                            kind: "delete",
                            question: text.endKeyAsk(keyName),
                            consequence: text.endKeyWhy,
                            confirm: text.endKey,
                          },
                        },
                      ]
                    : []
                }
              />
            ))}
          </Rows>
        ) : (
          <p className="text-muted-foreground">
            {canManage ? text.noKeys : `${text.noKeys} ${text.onlyOwners}`}
          </p>
        )}
      </Section>
      <FormDialog
        form={form}
        title={text.newKey}
        submit={text.newKey}
        isOpen={isMaking}
        onOpenChange={setIsMaking}
        needsPerson={{ kind: "allow", consequence: text.keysWhy }}
      >
        <TextField label={text.keyFor} hint={text.keyForHint} {...form.field("keyName")} />
      </FormDialog>
      <Dialog
        title={text.keyMade}
        description={text.keyStore(address)}
        isOpen={made !== undefined}
        onOpenChange={() => setMade(undefined)}
      >
        <CopyText text={made ?? ""} label={text.copy(text.keys)} />
      </Dialog>
    </div>
  );
}
