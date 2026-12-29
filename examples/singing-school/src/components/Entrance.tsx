import type { ReactNode } from "react";

/** The top of a page: its title on the blue wall, with a picture on the floor beside it. */
export const Entrance = ({
  title,
  picture,
  children,
}: {
  title: ReactNode;
  picture?: "class" | "coffee" | "key" | "kolam" | "lesson";
  children?: ReactNode;
}) => (
  <div className="bg-silk text-jasmine hem">
    <div className="page grid gap-x-16 lg:grid-cols-[3fr_2fr]">
      <div className="grid content-start gap-5 pt-8 pb-14 text-xl sm:pt-12 lg:pb-20">
        <h1>{title}</h1>
        {children}
      </div>
      {picture && (
        <img
          src={`/${picture}.svg`}
          alt=""
          className="mb-8 max-h-56 self-end justify-self-center lg:max-h-88 lg:justify-self-end"
        />
      )}
    </div>
  </div>
);
