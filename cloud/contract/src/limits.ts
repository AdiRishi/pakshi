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

export const workflowMeters = ["starts", "open", "previewStarts", "previewOpen"] as const;
export type WorkflowMeter = (typeof workflowMeters)[number];
export const countsOpen = (meter: WorkflowMeter) => meter === "open" || meter === "previewOpen";
export const isWorkflowMeter = (meter: string): meter is WorkflowMeter =>
  workflowMeters.some((choice) => choice === meter);

export interface WorkflowAdmission {
  readonly project: string;
  readonly previewId: string | null;
  readonly token: string;
  readonly restart: boolean;
  readonly previous?: { amount: number; until: number };
  readonly existing: number;
}

export interface WorkflowService {
  start(request: WorkflowAdmission): Promise<"start" | "wait" | "full" | "unavailable">;
  end(token: string): Promise<void>;
}
