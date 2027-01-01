import type { EmailPurpose } from "@repo/definition/wire";

export const usualEmailsADay = 1_000;
export const mostEmailsADay = 1_000_000;
export const codesADay = 2_000;

export const emailMeters = ["notice", "letter", "code", "recipients"] as const;
export type EmailMeter = (typeof emailMeters)[number];

export interface Limits {
  readonly forAll: number;
  readonly sites: readonly {
    readonly projectId: string;
    readonly name: string;
    readonly emailsADay: number | null;
  }[];
}

export type EmailWindows = Partial<Record<EmailPurpose, { amount: number; until: number }>>;

export interface MailService {
  readonly send: (
    request: { project: string; previewId: string | null; purpose: EmailPurpose },
    previous: () => Promise<EmailWindows>,
    send: () => Promise<void>,
  ) => Promise<
    { kind: "sent" } | { kind: "unavailable" } | { kind: "wait"; roomAt: number | null }
  >;
}
