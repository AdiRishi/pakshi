import { initials } from "../format.ts";

export function Avatar({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="bg-mint-wash text-mint-ink grid size-8 shrink-0 place-items-center rounded-full text-xs font-semibold"
    >
      {initials(name)}
    </span>
  );
}
