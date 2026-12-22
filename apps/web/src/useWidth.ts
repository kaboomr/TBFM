import { useLayoutEffect, useRef, useState } from 'react';

/** The width of an element, kept up to date. */
export function useWidth<T extends Element>(first: number): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(first);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const watch = new ResizeObserver(([e]) => { if (e) setWidth(Math.max(200, Math.round(e.contentRect.width))); });
    watch.observe(ref.current);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}
