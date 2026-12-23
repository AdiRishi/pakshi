export function Consequences({ items }: { items: readonly string[] }) {
  return (
    <ul className="marker:text-control mt-4 grid list-disc gap-2 pl-4.5">
      {items.map((item) => (
        <li key={item} className="pl-1 text-pretty">
          {item}
        </li>
      ))}
    </ul>
  );
}
