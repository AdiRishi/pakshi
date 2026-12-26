import { Fragment, type ReactNode } from "react";

/** A text of staff as they wrote it: an empty line begins a paragraph, and any other one a line. */
export const Paragraphs = ({ text }: { text: string }): ReactNode =>
  text.split(/\n{2,}/u).map((paragraph, at) => (
    <p key={at}>
      {paragraph.split("\n").map((line, index) => (
        <Fragment key={index}>
          {index > 0 && <br />}
          {line}
        </Fragment>
      ))}
    </p>
  ));
