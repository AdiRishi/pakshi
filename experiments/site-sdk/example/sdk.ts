import type { FieldValues } from "./field-values.d.ts"

type Options = { key: string; description: string }
type Field = Options & { kind: keyof FieldValues }
type Collection = { fields: Record<string, Field> }
type Config = { collections: Record<string, Collection> }

export function text(options: Options) {
  return { ...options, kind: "text" } as const
}
export function boolean(options: Options) {
  return { ...options, kind: "boolean" } as const
}
export function datetime(options: Options) {
  return { ...options, kind: "datetime" } as const
}
export function collection<const C extends Collection>(config: C) {
  return config
}
export function defineSite<const C extends Config>(config: C) {
  return config
}

type Expand<T> = { [K in keyof T]: T[K] } & {}

type Values<Fields extends Collection["fields"]> = {
  -readonly [K in keyof Fields]: FieldValues[Fields[K]["kind"]]
}
type Row<Fields extends Collection["fields"]> = Expand<
  Readonly<Values<Fields> & { id: string; version: number }>
>

type Records<Fields extends Collection["fields"]> = {
  get(id: string): Promise<Row<Fields> | null>
  create(input: Expand<Values<Fields>>): Promise<Row<Fields>>
}

export type Client<Site extends Config> = {
  data: {
    [K in keyof Site["collections"]]: Records<Site["collections"][K]["fields"]>
  }
}
