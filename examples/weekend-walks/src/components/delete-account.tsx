import { accountMessages } from "../account-messages";
import { deleteAccount, getVisitor, refusal } from "../auth";
import { StepTitle } from "./account-form";
import { Stop } from "./stop";
import { ConfirmChange, type ChangeProps } from "./two-step-forms";

export function DeleteAccount({ onDeleted, ...change }: ChangeProps & { onDeleted: () => void }) {
  const t = accountMessages[change.locale];
  return (
    <ol className="route trail sign-in">
      <Stop state="here">
        <StepTitle>{t.confirmDelete}</StepTitle>
        <ConfirmChange
          {...change}
          submit={t.deleteNow}
          submitting={t.deleting}
          change={async (password) => {
            try {
              await deleteAccount(password);
            } catch (error) {
              // The reply can be lost after the server deleted the account.
              if (!(error instanceof Error) || refusal(error) !== "unavailable") throw error;
              if (await getVisitor()) throw error;
            }
            onDeleted();
          }}
        >
          <p className="mt-1">{t.deleteWarning}</p>
          <p className="mt-2">{t.deleteKept}</p>
        </ConfirmChange>
      </Stop>
    </ol>
  );
}
