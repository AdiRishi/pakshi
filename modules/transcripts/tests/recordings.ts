/** Files that ffmpeg made: `color=black:s=16x16:r=1` as the picture and `anullsrc=r=8000` as the sound. */
const unpack = (packed: string) =>
  new Response(
    new Blob([Uint8Array.fromBase64(packed)]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).blob();

/** A film of 205 seconds, with the sound as AAC between the pictures. */
export const film = async () =>
  new File(
    [
      await unpack(
        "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",
      ),
    ],
    "film.mp4",
    { type: "video/mp4" },
  );

/** 205 seconds as MP3. */
export const talk = async () =>
  new File(
    [
      await unpack(
        "H4sIAAAAAAACA+3Pf0TccRgH8G9dEplmZJOIK5uYc7fLiUizHTVl9MPEmGzOMlpkicSMiYkZY0YiY8aYJjERSRkzEjFjRo5EJNbImHa3rPVHU3F/zev9z+PD4/V5P02X4wVBNpXtbW3JzCwJglBzV38qEY/EEpFYNBr8zU66dn7v0dSTuru7XxwOQuHbQaiwqPjEyVOlp8vKK8JV56rPR2LxRG1dfcOlZOOVlqut7dc6r9/oupXqvtPT23dvYHDo/oOHw49GHj95+uz56Nj4i5evXr+ZmJx6Nz0zO7fw/sPHxaXlT5+/fF1Jr66tb2x++77942f230y5m5lyF2r2FQvyt3Znpkf10Nm84HjZSZ/J3hVq/O1fbEnWRKIdh+WAvaxT98fpOGL+4fTnyHmbI2eew+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hw+FwOBwOh8PhcDgcDofD4XA4HA6Hk1vngPyvzi8R+DExlSIDAA==",
      ),
    ],
    "talk.mp3",
    { type: "audio/mpeg" },
  );

/** A film without sound. */
export const mute = async () =>
  new File(
    [
      await unpack(
        "H4sIAAAAAAACA31UPYwcNRT2ZklyghRXnBSKK0ySgiK3NzP7k8uKkTgdEVuARENEgRh5bM/OsPbYZ3v3dtNwSEhQU6SgoKADAQVNaEBXQAUlBSfRIAQCIQU60pDleXaO3Rwho7Hf83vfe8/vZwYhhDM304VVEqEzyFNYEZnQUOpOiBBaywznoPtZMuKAfnLu7Hz+4Q83fvvil+PBndtXv8fHl+/+MY16HbyFqTIch70uNu0oinDa7vaCLgHFoAWA7RdfuvH8Vgfv3twDJOMUFHtKzwTPHI6CoL0VBVEXhLlzur+9fXBw0JoUjCtBypYyw20fpZU7KQCjtCtUafuYkpTQOMSGZ3EbM54KRUdx2A/6ASYlETPL42Da7gfTMGxjyeOcT7Edp8Bdw9rOwBT2xLA4bAVgBBuWxZSzxHsMwSIxpBzyOOxhmhslSQKmIXaGC1FY4HamO4w6YOi+jAO4AmG3VMnjKLwahjgj1iXajgrtEQsH+zpRWWa5i7ci7HIDFt6RUGpEcjgkS5kVBeVLQYBLU8WghSTO36MoHTeCAAjkqRgbMkuokpo4OFMokTOkKMEFAA3xmMwQyS0UK030DPiCxdCrhDCifRZpkhbER2KF4VVeB7wY5i4FTmleJkOlQbsQajAd8Rn4jqNuULOJLEp/dcpLTscu7gS4Cu4rarjNwdrQ5N9svd7QmJoMyxTK6rOCQxy1WwHe97nEQasHrPZ+K0qmce86MNZxHXdwoaFHMA/QQvBF9qH9vpnoEAZ4nb/zFro4v//Xd3e+/ezu+ctv+qHefe+S2E3u/+n5xvu7s7NvvAvy5o5UagIyISc5Qw88zV8ReuJz1ED+XT6NB1Gnz8+iRz5n4H0bCjMC/lU3qmI2/+sN4qJHx3lo3PV6IXSFM2eBbnJh3dLC+z2sbRtzyQoCDJbsdO7e2xF6+avqsJUzYU40/vNcRd70n+uAlExwj2l8BB3LgNmYyMrp6jWvsIVuk8FYrKRxYWwEXvCN161LBfBfWmfZCuZT/4f6n1L4pNfRAOjgBHHhBcBjUaT+D/KwRjw5n8PeAdReg6HH5z+ii0OgHx+/dvScb8ljflt7ZnD7lQY6l//+0zeXjv6+d6+KpYnV9S382oAJrkt8/oMT79ZV5T+5bbNu0AZktSr362m6xDYXssNaf1TTynYTbOkp2xqPMOhurc4ujNnXvrL1grhUrdgGsOIxc779Xckr6p+nVlsN42GI1mK1bGsFzNM/ltmCUkUGAAA=",
      ),
    ],
    "mute.mp4",
    { type: "video/mp4" },
  );

/** A box without meaning, which makes an MP4 too large to be heard in one go. */
function room() {
  const box = new DataView(new ArrayBuffer(6_000_000));
  box.setUint32(0, box.byteLength);
  new Uint8Array(box.buffer).set(new TextEncoder().encode("free"), 4);
  return box.buffer;
}

/** What a screen recorder writes. */
export const fragments = async () =>
  new File(
    [
      await unpack(
        "H4sIAAAAAAACA9VVTYgcRRSunv1JCIvsYZc1EEiZrCezs909PyaLLbuswTkoCOIiKjbVXdXbzfRPbVXN7EwOugEPEW8ecsjBkyBKvHjJSdyDuRiPHlwIgoiCCIknzcWMr7pnsr3rZElAD/ZM9XtV9f7qfa9eI4QWA9XnkcwShCpIUxhNGDbp+lbC6xZCk58kWdZFCMVJN6TowHN6NSdG/t9/jINSh+er6MinAgp3lSBt4N9S7dznxBHWH8/v7HAg44OERgQYnNDD5yoifO3rnCyFNBajnW5EWVlyA+ZZi6Q0ZlrGaCZRGgAz101yo+UQFmmxd4oKFpRCnOmIGA/5P6TyYqCfSSVpSeaaBuShCZiFXwtoayQx8xLI4zjyenazPi5VTw4G8K6D1LpB0YnBj2hhE+j1vbd3X9DpntSv48+1rr5uoOnwt59undn969693Bcnkg+j0GNWKiXLsUDkfmk+B/NLh+OVys9KOH11BNyVcUAbj11mxpsPh7so43Fwy6yTliVfhTktwT09hHtWJgeMPgrU3wyhfucQ1CncO/KPIxlF1Q5vXJNJmid9Ymdn52nI0STQhdX5B8c5vToFK1PzVzZ+RtPAGTqNc54SCpVk/h34UCvpsp5OrRI5RaXyKD/l/cqYfadDlT55I2FqlIGnynAAhIJwHpeVjkexhEMZH0ObyqFIgrCcTg61pdcXVbF+Yd/x5K2iSio3i4JCcyqg6lBUphK6Bk5MFXVpXC8KsnIToR3NzCC0O6TalnFqjL/Kvr/ntdL8cGGcv9uFvwm9fBJ03h/pIH0p89f/jRq7BZ14I6EEsKp8Pj01GHx6++KvX/6y17px9dz3eO/snbu6V+El7GeCYavZwKJm2zb2ao2m2SCw0aqCwPLLr1x8camO1zbWQZIyHzbWM96PWaCwbZq1Jdu0G7AYKsVXlpe3t7erumlnMUmrmdhc1l6qoUpikMm4irJUrmCfeMR3LAy31alhyrw489uOtWKumJikJO5L5pi92orZs6waTpgTsh6WHQ+4ZzGXfVCFtyuoY1VNUIIXTqIeo662aIGGK0i6yRyrif1QZAlxQdXSFyKOIwnc+d556itg/K3EMSEEQi9lKXNs65xl4YBI5XLZjriWKAxscTcLAsmUs2RjFQrQ0IbiLGuTECbu/pqMI5/tL5g4FbkPP0qI0nFEqWIiJiAE617cEaTv+lnCiYK5DymCoo5SMAGCgmiZQJCESUiW5/I+8BF1ACuXUML1KTzXi4j2BDeW5efaZtFmqDzgMs5SdzPjsFssclBtsz7YduyGOWRdaK06dJ+lzO8op27i3LnOqGAyBG3huw9Oq/eF7/giwAm0OaZPBRPHrlVNvKXP4pjVJrBc280p6TnNC8BIxbhTxxEHjKAeAEKwRbYAfg1mfstn2ZX30MLg/p/f3fj2izvHzl7WjWft2pl4zb3/u+aNj9b6U+9+ePmHCtKf3mataterFmhDV3gCOt+x/3bARwMAAfqMAmoc/HgM6Q4adSEjb3dl0cr4T+hIFHqqGDX89G+bpfI6NwoAAA==",
      ),
      room(),
    ],
    "frag.mp4",
    { type: "video/mp4" },
  );

/** A film from a camera that writes the sound as PCM. */
export const camera = async () =>
  new File(
    [
      await unpack(
        "H4sIAAAAAAACA+3TP2gkVRwH8LeJOYOmSBFIisA97lJYJJuZ3WQ9ww1cyN25xR0cCMFCHd7Oe5sZMv/y5iW7e81FsLC2uOIKrRUFsblKCYKVlhYGbEQQRDhtxGu8+Hu7k2SzFwOC5feTzM6b9+f35r33G8bYTNv08h3DOWNjbHBnk51IKsa+UokUhuo/uzRxdPTxj7d+/fKXw+bjh4s/8MOrT37v1horfIkHmVbcbaxyXa/VarxVX204q4IamlXqsHz33q3Xl1b4+uYG9ZQqoIaNLO/Fqm14zXHqSzWntkqVoTH52vJyp9Op7tHsWSzSaqa3lu0s1dAkMfXJchNlabHGA9ESgedyrdpenUvVirNg23PXnDWHi1TEvUJ5Tre+5nRdt84T5YWqy4vdFpVe5XnRo6H062vpuVWHBtEPT6Kukr6N6NIIX4t0S3lugwehzhLh01CXG63iOCqodK17TQaGCsFO4jn0CkLez1Ll1dxF1+VtURg/L7aj3PYYBNjJ/azdLpTxlmrchJpG2EBxlm2LkB7807oijgJ1WuHwVPfnCKJEGPseUWqUjgV1ovpWvKtFzw+yJBeGngPaIqNFlFII6qiF7dPWIlEFbVbLz3tUjqRHZ+ULKXK7ipbfioSdSUZa9dfVUdFWaFpUynKV+ltZTq2DypyGbqsexfZqq05Z9JMota8eqFQFu8ZbcXh/crujWhUhjdaBf7Ja264DL9BtnrRoW+2q6MGr1asO37Fr8Zxqg4q5jdu/i67XeI0KhVG5t8KjnM6I8oGOkGKJHTp+e5hsnxJ4Wr3/Hps9evbX94+/++LJi1fftUm9/uhKvO4/+8OWKx+u9yYefGDrAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhkxMJlm2R4U42Qvl2bbLNxh7+4BVmP0/VRkJMfJ84+IJxxkb+8hosU3lt8x2f87x56PRvOziec6dd7q8GFtQ0hR0n1dxYU5H2Lj75dix2URGggo8kaNrt9EO2IOj/sNSKGNtC0kY671IquGeU5tUkTVFKmNFnSpfJ1HapvqZvaQfdPg1F48DSQq0q2M+HOjlm8KIkzhsQQ7izEut2kNLnirH2WPZLEwrpvInhSnkUJ9HYi9wh7fp9u2792jBrH9N01+Tis3jHlN3qD+Po1a31lg579DmjuxGrFCvjYpkLx39xGa36P7p4TsHN+3xvWB/Jq83H75ZYZfC337+9srB30+f9g8kF0VevoW95grTP5bjNxsvD26GVjBcb69XgtO+44O6/bL9oLz3x87T2GBkbNmfcWq7P5J+39hdLC+aN8iGxi7Q7c8L0nPsnPSsVP77Z3FBeh6PrST/np6DT/O89Cyy3fRMer5BFfI0PefK9JwukjNB/+fUZJ+XqXlnJDWvF1nHPLdFlcFXe3mwS3NBKAaLkGe2cSR5+ptVOT8BTtpmhhJgrKwfOfTxyj8V+CIOicMAAA==",
      ),
      room(),
    ],
    "pcm.mov",
    { type: "video/quicktime" },
  );

/** Mono 8 kHz PCM. A word marker every 2.5 seconds travels with the audio across cuts. */
export function tape(seconds = 205, speech = "") {
  const header = new DataView(new ArrayBuffer(44));
  const name = (at: number, text: string) =>
    new Uint8Array(header.buffer).set(new TextEncoder().encode(text), at);
  const sound = new Uint8Array(seconds * 8000).fill(128);
  for (const [index, word] of speech.split(" ").entries())
    if (word) sound.set(new TextEncoder().encode(word + "\0"), index * 20_000);
  name(0, "RIFF");
  header.setUint32(4, 36 + sound.length, true);
  name(8, "WAVEfmt ");
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 8000, true);
  header.setUint32(28, 8000, true);
  header.setUint16(32, 1, true);
  header.setUint16(34, 8, true);
  name(36, "data");
  header.setUint32(40, sound.length, true);
  return new File([header.buffer, sound], "tape.wav", { type: "audio/wav" });
}

/** The film as a download that was interrupted leaves it. */
export const half = async () =>
  new File([(await film()).slice(0, 12_000)], "half.mp4", { type: "video/mp4" });

/** The MP3 with four megabytes after its first 45 seconds that aren't sound, such as a cover. */
export async function joinedTalk() {
  const whole = await talk();
  const cover = new Uint8Array(4_000_000).fill(0x55);
  return new File([whole.slice(0, 45_000), cover, whole.slice(45_000)], "joined.mp3", {
    type: "audio/mpeg",
  });
}

/** The film with the places of its first and its second piece of sound the wrong way round. */
export async function mixedUp() {
  const bytes = await (await film()).bytes();
  const names = new TextDecoder("latin1").decode(bytes);
  const table = names.indexOf("stco", names.indexOf("soun"));
  const [first, second] = [
    bytes.slice(table + 12, table + 16),
    bytes.slice(table + 16, table + 20),
  ];
  bytes.set(second, table + 12);
  bytes.set(first, table + 16);
  return new File([bytes], "mixed-up.mp4", { type: "video/mp4" });
}
