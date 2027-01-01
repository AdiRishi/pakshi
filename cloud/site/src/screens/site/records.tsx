import { CopyText, Empty, FormDialog, MomentField, Section, useForm } from "@repo/ui";
import { DatabaseBackup, History } from "lucide-react";
import { useAction } from "pakshi/react";
import { useState } from "react";

import { rewindSite } from "../../pages/site";
import { useWords } from "../../words";
import { Row, Rows } from "../frame/rows";
import { orRefuseForm } from "../use-do";
import { useSite } from "./frame";
import { useLastRewind } from "./last-rewind";
import { words } from "./settings-words";

/** What brings back data. To go back to earlier code is on the page of the releases. */
export function Records() {
  const { name, live, permissions, canChange } = useSite();
  const text = useWords(words);
  const rewinds = useLastRewind();
  const { run } = useAction(rewindSite);
  const [isOpen, setIsOpen] = useState(false);
  const form = useForm<{ to: string | null }>({
    saved: { to: null },
    required: ["to"],
    // On the clock of this computer, as the field shows it.
    save: async ({ to }) => {
      const refused = await orRefuseForm(run)({ name, to: new Date(to ?? "") });
      return refused ?? setIsOpen(false);
    },
  });
  if (!live) return <Empty title={text.noRecordsYet}>{text.noRecordsYetWhy}</Empty>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Section title={text.data} description={text.dataWhy}>
        <Rows label={text.data}>
          {permissions.includes("data.rewind") && (
            <Row
              icon={<History />}
              title={text.rewind}
              detail={canChange ? text.rewindShort : text.afterItIsOnline}
              actions={
                canChange ? [{ label: text.rewindChoose, onAction: () => setIsOpen(true) }] : []
              }
            />
          )}
          {rewinds.map(({ key, row }) => (
            <Row key={key} {...row} />
          ))}
          {permissions.includes("data.export") && (
            <Row icon={<DatabaseBackup />} title={text.backup} detail={text.backupWhy}>
              <CopyText text={`npx pakshi backup ../${name}-backup`} label={text.copyCommand} />
            </Row>
          )}
        </Rows>
      </Section>
      {permissions.includes("data.rewind") && canChange && (
        <FormDialog
          form={form}
          title={text.rewindAsk}
          submit={text.rewindYes}
          isOpen={isOpen}
          onOpenChange={setIsOpen}
          needsPerson={{ kind: "delete", consequence: text.rewindWhy }}
        >
          <MomentField label={text.rewindTo} hint={text.rewindHint} {...form.field("to")} />
        </FormDialog>
      )}
    </div>
  );
}
