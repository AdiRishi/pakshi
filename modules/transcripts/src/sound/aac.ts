/** What a decoder has to know about the AAC in an MP4. */
interface AacFormat {
  readonly profile: number;
  readonly rate: number;
  readonly channels: number;
}

/** The numbers of the parts in `esds` that lead to the format. */
const [stream, decoder, format] = [3, 4, 5];
const isAac = (kind: number) => kind === 0x40 || (kind >= 0x66 && kind <= 0x68);

/** Reads the format from the description of the sound, which QuickTime writes a little differently. */
export function readAacFormat(description: Uint8Array): AacFormat | undefined {
  const name = new TextDecoder("latin1").decode(description).indexOf("esds");
  if (name < 0) return undefined;
  let at = name + 8;
  for (;;) {
    const part = description[at];
    at += 1;
    while ((description[at] ?? 0) >= 0x80) at += 1;
    at += 1;
    if (part === stream) at += 3;
    else if (part === decoder && isAac(description[at] ?? 0)) at += 13;
    else if (part === format) return readBits(description.subarray(at));
    else return undefined;
  }
}

function readBits(bytes: Uint8Array): AacFormat | undefined {
  const bits = [...bytes.subarray(0, 5)].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  const read = (from: number, length: number) =>
    Number.parseInt(bits.slice(from, from + length), 2);
  // With 5 and 29, the sound inside is plain AAC, and a decoder finds the rest by itself.
  const isExtended = read(0, 5) === 5 || read(0, 5) === 29;
  const profile = isExtended ? read(17, 5) : read(0, 5);
  const [rate, channels] = [read(5, 4), read(9, 4)];
  const fits = profile >= 1 && profile <= 4 && rate <= 12 && channels >= 1 && channels <= 7;
  return fits ? { profile, rate, channels } : undefined;
}

const headLength = 7;

/** Puts the head before each frame with which AAC can be a file of its own (ADTS). */
export function aacFile(
  { profile, rate, channels }: AacFormat,
  sound: Uint8Array,
  lengths: readonly number[],
) {
  const file = new Uint8Array(sound.length + lengths.length * headLength);
  let from = 0;
  let at = 0;
  for (const length of lengths) {
    const size = length + headLength;
    file.set(
      [
        0xff,
        0xf1,
        ((profile - 1) << 6) | (rate << 2) | (channels >> 2),
        ((channels & 3) << 6) | (size >> 11),
        (size >> 3) & 0xff,
        ((size & 7) << 5) | 0x1f,
        0xfc,
      ],
      at,
    );
    file.set(sound.subarray(from, from + length), at + headLength);
    from += length;
    at += size;
  }
  return file;
}
