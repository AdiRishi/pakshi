export type FieldType = "text" | "integer" | "date" | "dates";
interface FieldOptions {
  readonly type: FieldType;
  readonly key?: string;
}
export type Field =
  | FieldType
  | (FieldOptions & { readonly optional?: boolean; readonly editable?: boolean });
export type Values = Readonly<Record<string, string | number | readonly string[]>>;
export type Changes = Readonly<Record<string, Values[string] | null>>;
export interface Collection {
  readonly label: string;
  readonly fields: Readonly<Record<string, Field>>;
  readonly managed?: Readonly<Record<string, FieldType | FieldOptions>>;
}
export interface DataConfig {
  readonly id: "data";
  readonly collections: Readonly<Record<string, Collection>>;
}

export interface PrivateRecord {
  readonly id: string;
  readonly version: string;
  readonly owner: string;
  readonly createdAt: number;
  readonly values: Values;
}
export interface RecordPage {
  readonly items: readonly PrivateRecord[];
  readonly nextCursor: string | null;
}
export type Bounds<T> = Readonly<Record<"gt" | "gte" | "lt" | "lte", T>>;
export interface RecordQuery {
  readonly where?: Readonly<Record<string, Changes[string] | Partial<Bounds<string | number>>>>;
  readonly orderBy?: Readonly<Record<string, "asc" | "desc">>;
  readonly limit?: number;
  readonly cursor?: string;
}
export type WriteResult =
  | { readonly status: "saved"; readonly record: PrivateRecord }
  | { readonly status: "invalid" | "conflict" | "forbidden" | "missing" };

export interface RecordsApi {
  recordCreate(
    collection: string,
    key: string,
    values: Values,
    cookie?: string,
    retryOnly?: boolean,
  ): Promise<WriteResult>;
  recordCreateIfAbsent(
    collection: string,
    key: string,
    values: Values,
    cookie?: string,
  ): Promise<WriteResult>;
  recordGet(collection: string, id: string, cookie?: string): Promise<PrivateRecord | null>;
  recordUpdate(
    collection: string,
    id: string,
    ifVersion: string,
    changes: Changes,
    cookie?: string,
  ): Promise<WriteResult>;
  recordList(
    collection: string,
    query?: RecordQuery | string,
    cookie?: string,
  ): Promise<RecordPage | null>;
}

export interface StaffActor {
  readonly id: string;
  readonly owner: boolean;
}

export interface RecordAction {
  readonly id: string;
  readonly version: string;
  readonly value: string;
}

export type StaffInvocation = {
  readonly collection: string;
  readonly actor: StaffActor;
} & (
  | {
      readonly operation: "list";
      readonly records: readonly PrivateRecord[];
      readonly locale: string;
    }
  | { readonly operation: "apply"; readonly record: PrivateRecord; readonly value: string }
);

export interface RecordCard {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly choices: readonly { readonly label: string; readonly value: string }[];
}
export type StaffDecision =
  | { readonly status: "allowed"; readonly cards: readonly RecordCard[] }
  | { readonly status: "update"; readonly changes: Values }
  | { readonly status: "forbidden" | "invalid" | "conflict" };
export type InvokeStaff = (invocation: StaffInvocation) => Promise<StaffDecision>;

export interface StaffPage {
  readonly items: readonly (RecordCard & { readonly version: string })[];
  readonly nextCursor: string | null;
}
