import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

import * as Schema from "effect/Schema";

import type { Browser } from "./browser.ts";

const origin = "https://school.example";
const text = (bytes: Buffer) => bytes.toString("base64url");
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest();

type Cbor = number | string | Buffer | Cbor[] | ReadonlyMap<number | string, Cbor>;
const head = (kind: number, size: number) => {
  if (size < 24) return Buffer.from([(kind << 5) | size]);
  return size < 256
    ? Buffer.from([(kind << 5) | 24, size])
    : Buffer.from([(kind << 5) | 25, size >> 8, size & 255]);
};
/** The little of CBOR that a passkey needs. */
function encode(value: Cbor): Buffer {
  if (typeof value === "number") return value < 0 ? head(1, -1 - value) : head(0, value);
  if (typeof value === "string") return Buffer.concat([head(3, value.length), Buffer.from(value)]);
  if (value instanceof Uint8Array) return Buffer.concat([head(2, value.length), value]);
  if (Array.isArray(value)) return Buffer.concat([head(4, value.length), ...value.map(encode)]);
  const parts = [...value].flatMap(([key, one]) => [encode(key), encode(one)]);
  return Buffer.concat([head(5, value.size), ...parts]);
}

const Answered = Schema.fromJsonString(
  Schema.Struct({
    options: Schema.optionalKey(Schema.fromJsonString(Schema.Struct({ challenge: Schema.String }))),
    to: Schema.optionalKey(Schema.String),
    isAdded: Schema.optionalKey(Schema.Boolean),
    failed: Schema.optionalKey(Schema.String),
  }),
);
const readAnswered = Schema.decodeUnknownSync(Answered);

const signInPath = "/pakshi/sign-in/passkey";
const newPath = "/pakshi/account/passkey";

/** What the script of a page does at one of the two addresses. */
export async function askWith(
  browser: Browser,
  path: typeof signInPath | typeof newPath,
  values: Readonly<Record<string, string>> = {},
) {
  const body = new FormData();
  for (const [name, value] of Object.entries(values)) body.set(name, value);
  const answer = await browser.send(new URL(path, origin), { method: "POST", body });
  return { status: answer.status, ...readAnswered(await answer.text()) };
}

/** What a browser adds to a new passkey, or says about it. */
interface Said {
  readonly fmt?: string;
  readonly attStmt?: Cbor;
  readonly transports?: readonly string[];
  /** In place of the ID in the authenticator's data. */
  readonly id?: string;
}
interface Trick {
  /** The page that asks the phone for the passkey. */
  readonly page?: string;
  /** Whether its owner has shown a finger, a face or a PIN. */
  readonly isUnlocked?: boolean;
}

/** A phone with one passkey, in software. */
export class Phone {
  readonly #keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  readonly #id: Buffer;
  constructor(id: Buffer = randomBytes(16)) {
    this.#id = id;
  }

  /** Another phone that says that it is this one. */
  copied() {
    return new Phone(this.#id);
  }

  get id() {
    return text(this.#id);
  }
  #credential(response: Readonly<Record<string, string | readonly string[]>>, id = this.id) {
    return JSON.stringify({ id, rawId: id, type: "public-key", response });
  }
  #client(type: string, challenge: string, { page = origin }: Trick) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: page, crossOrigin: false }));
  }
  #data({ isUnlocked = true }: Trick, more?: Buffer) {
    // Somebody is there, 4 for a finger, a kept copy, and 64 for what follows.
    const flags = 0x19 | (isUnlocked ? 4 : 0) | (more ? 0x40 : 0);
    const start = Buffer.concat([hash("school.example"), Buffer.from([flags, 0, 0, 0, 0])]);
    return more ? Buffer.concat([start, more]) : start;
  }

  /** `attStmt` is what the browser says about its maker, although nobody asks for that. */
  async add(
    browser: Browser,
    { fmt = "none", attStmt = new Map(), transports = ["internal"], id }: Said = {},
  ) {
    const { options, ...rest } = await askWith(browser, newPath, { returnTo: "/you" });
    if (!options) return rest;
    const { x = "", y = "" } = this.#keys.publicKey.export({ format: "jwk" });
    const key = encode(
      new Map<number, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(x, "base64url")],
        [-3, Buffer.from(y, "base64url")],
      ]),
    );
    const about = [Buffer.alloc(16), Buffer.from([0, this.#id.length]), this.#id, key];
    const authData = this.#data({}, Buffer.concat(about));
    const object = new Map<string, Cbor>([
      ["fmt", fmt],
      ["attStmt", attStmt],
      ["authData", authData],
    ]);
    const answer = this.#credential(
      {
        clientDataJSON: text(this.#client("webauthn.create", options.challenge, {})),
        authenticatorData: text(authData),
        attestationObject: text(encode(object)),
        transports,
      },
      id,
    );
    return askWith(browser, newPath, { answer });
  }

  /** What it says to a question. */
  answer(challenge: string, trick: Trick = {}) {
    const client = this.#client("webauthn.get", challenge, trick);
    const data = this.#data(trick);
    const signature = sign("sha256", Buffer.concat([data, hash(client)]), this.#keys.privateKey);
    return this.#credential({
      clientDataJSON: text(client),
      authenticatorData: text(data),
      signature: text(signature),
    });
  }

  async signIn(browser: Browser, returnTo = "/", trick: Trick = {}) {
    const { options } = await askWith(browser, signInPath);
    const answer = this.answer(options?.challenge ?? "", trick);
    return askWith(browser, signInPath, { answer, returnTo });
  }
}
