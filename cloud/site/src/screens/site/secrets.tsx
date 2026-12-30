import {
  FormDialog,
  Loading,
  Notice,
  PasswordField,
  RadioField,
  Section,
  TextField,
  useForm,
} from "@repo/ui";
import { LockKeyhole } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { forgetSecret, saveSecret } from "../../pages/settings";
import { useWords } from "../../words";
import { Row, Rows } from "../frame/rows";
import { orRefuseForm, orSay } from "../use-do";
import { useSite } from "./frame";
import { words } from "./settings-words";
import { useSecrets } from "./use-secrets";

interface Wanted {
  /** `null` for one whose name somebody still types. */
  readonly name: string | null;
  readonly reader: "site" | "runtime";
}

export function Secrets() {
  const { name, canChange, permissions } = useSite();
  const canSet = canChange && permissions.includes("secrets.set");
  const text = useWords(words);
  const [changes, setChanges] = useState(0);
  const data = useSecrets(changes);
  const deleting = useAction(forgetSecret);
  const [wanted, setWanted] = useState<Wanted | null>(null);
  if (!data) return <Loading />;
  if ("problem" in data) return <Notice tone="bad">{data.problem}</Notice>;
  const missing = data.missing.toSorted((a, b) => Number(!!a.company) - Number(!!b.company));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {missing.length > 0 && (
        <Section
          title={text.missing}
          description={
            missing.some(({ company }) => company === null) ? text.requiredWhy : text.forPayingWhy
          }
        >
          <Rows label={text.missing}>
            {missing.map((secret) => (
              <Row
                key={secret.name}
                icon={<LockKeyhole />}
                title={secret.name}
                detail={
                  secret.company === null
                    ? text.readers[secret.reader]
                    : text.payWith(secret.company)
                }
                state={{
                  tone: secret.company === null ? "bad" : "waiting",
                  label: secret.company === null ? text.required : text.forPaying,
                }}
                actions={
                  canSet
                    ? [{ label: text.set, about: secret.name, onAction: () => setWanted(secret) }]
                    : []
                }
              />
            ))}
          </Rows>
        </Section>
      )}
      <Section
        title={text.secrets}
        description={text.secretsWhy}
        action={
          canSet
            ? { label: text.newSecret, onAction: () => setWanted({ name: null, reader: "site" }) }
            : undefined
        }
      >
        {data.saved.length ? (
          <Rows label={text.secrets}>
            {data.saved.map((secret) => (
              <Row
                key={secret.name}
                icon={<LockKeyhole />}
                title={secret.name}
                detail={text.readers[secret.reader]}
                actions={
                  canSet
                    ? [
                        {
                          label: text.replace,
                          about: secret.name,
                          onAction: () => setWanted(secret),
                        },
                      ]
                    : []
                }
                {...(canChange &&
                  permissions.includes("secrets.delete") && {
                    more: {
                      label: text.moreFor(secret.name),
                      groups: [
                        [
                          {
                            label: text.deleteSecret,
                            onAction: async () => {
                              await orSay(deleting.run)({ name, secret: secret.name });
                              setChanges((count) => count + 1);
                            },
                            asks: {
                              kind: "delete",
                              question: text.deleteSecretAsk(secret.name),
                              consequence: text.deleteSecretWhy,
                              confirm: text.deleteSecret,
                            },
                          },
                        ],
                      ],
                    },
                  })}
              />
            ))}
          </Rows>
        ) : (
          <p className="text-muted-foreground">{text.noSecrets}</p>
        )}
      </Section>
      {canSet && wanted && (
        <SetSecret
          key={wanted.name}
          wanted={wanted}
          onClose={() => {
            setWanted(null);
            setChanges((count) => count + 1);
          }}
        />
      )}
    </div>
  );
}

function SetSecret({ wanted, onClose }: { readonly wanted: Wanted; readonly onClose: () => void }) {
  const { name: site } = useSite();
  const text = useWords(words);
  const { run } = useAction(saveSecret);
  const form = useForm<{ name: string; value: string; reader: "site" | "runtime" | null }>({
    saved: { name: wanted.name ?? "", value: "", reader: wanted.reader },
    required: ["name", "value", "reader"],
    save: async ({ name, value, reader }) =>
      orRefuseForm(run)({
        name: site,
        secrets: [{ name: name.trim(), value, reader: reader ?? "site" }],
      }),
  });
  return (
    <FormDialog
      form={form}
      title={wanted.name ?? text.newSecret}
      submit={text.saveSecret}
      done={text.secretSaved}
      isOpen
      onOpenChange={onClose}
    >
      {wanted.name === null && (
        <>
          <TextField
            label={text.secretName}
            hint={text.secretNameHint}
            autoComplete="off"
            {...form.field("name")}
          />
          <RadioField
            label={text.reader}
            choices={(["site", "runtime"] as const).map((value) => ({
              value,
              label: text.readers[value],
            }))}
            {...form.field("reader")}
          />
        </>
      )}
      <PasswordField
        label={text.secretValue}
        autoComplete="new-password"
        {...form.field("value")}
      />
    </FormDialog>
  );
}
