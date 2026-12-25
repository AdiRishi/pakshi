import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * Reads the newest value, for work that ends after the page was drawn again. Two of them can end
 * before it is drawn once more, so whoever changes the value also says so with `write`.
 */
export function useLatest<Value>(value: Value) {
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  }, [value]);
  const read = useCallback(() => latest.current, []);
  const write = useCallback((next: Value) => {
    latest.current = next;
  }, []);
  return { read, write };
}
