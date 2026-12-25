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

/** 205 seconds as WAV, with 8,000 bytes for each. */
export function tape() {
  const header = new DataView(new ArrayBuffer(44));
  const name = (at: number, text: string) =>
    new Uint8Array(header.buffer).set(new TextEncoder().encode(text), at);
  const sound = new Uint8Array(205 * 8000).fill(128);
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
