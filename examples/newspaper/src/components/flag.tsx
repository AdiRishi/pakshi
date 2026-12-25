import type { FlagName } from "../sections";

const designs = {
  papa: <path className="ink" d="M0 0h30v20H0zM10 6v8h10V6z" fillRule="evenodd" />,
  echo: (
    <>
      <path className="ink" d="M0 0h30v10H0z" />
      <path className="red" d="M0 10h30v10H0z" />
    </>
  ),
  sierra: <path className="ink" d="M10 6h10v8H10z" />,
  juliett: <path className="ink" d="M0 0h30v7H0zm0 13h30v7H0z" />,
  charlie: (
    <>
      <path className="ink" d="M0 0h30v4H0zm0 16h30v4H0z" />
      <path className="red" d="M0 8h30v4H0z" />
    </>
  ),
  uniform: <path className="red" d="M0 0h15v10H0zm15 10h15v10H15z" />,
} satisfies Record<FlagName, React.ReactNode>;

export function Flag({ name }: { name: FlagName }) {
  return (
    <svg className="flag" viewBox="0 0 30 20" aria-hidden="true">
      <path className="cloth" d="M0 0h30v20H0z" />
      {designs[name]}
    </svg>
  );
}
