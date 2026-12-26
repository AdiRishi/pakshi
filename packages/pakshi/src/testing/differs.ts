/** Whether something in these fields is another in each language, also inside a list or a group. */
type InEach<F> = {
  [K in keyof F]: F[K] extends { translated: true }
    ? true
    : F[K] extends { readonly fields: infer Inside }
      ? InEach<Inside>
      : F[K] extends { readonly types: infer Types }
        ? { [T in keyof Types]: InEach<Types[T]> }[keyof Types]
        : false;
}[keyof F];
/** Whether the languages of a collection differ. A single in which nothing is translated is the same in all of them. */
export type Differs<C> = C extends { readonly made: "single"; readonly fields: infer F }
  ? true extends InEach<F>
    ? true
    : false
  : true;
