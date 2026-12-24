import type { StaffClient } from "@pakshi/staff";
import type config from "@repo/weekend-walks/pakshi.config.ts";
import type { Client } from "pakshi";

/** What an example marked `check` may use without declaring it. The site is Weekend Walks. */
declare global {
  const site: Client<typeof config>;
  const staff: StaffClient;

  const answers: Parameters<typeof site.forms.submit>[1]["answers"];
  const asOf: Date;
  const booking: { readonly id: string; readonly version: string };
  const byteCount: number;
  const checkoutId: string | undefined;
  const collections: { readonly walks: { readonly fieldsVersion: string } };
  const date: string;
  const displayedRevision: number;
  const leaderId: string;
  const patient: { readonly email: string };
  const purchase: { readonly id: string };
  const request: Request;
  const reviewedVersion: string;
  const row: {
    readonly reference: string;
    readonly name: string;
    readonly start: Date;
    readonly place: string;
  };
  const submissionKey: string;
  const walkId: string;
}
