import { useEffect, useState, type RefObject } from 'react';

const DEFAULT_MARGIN_PX = 500;

/**
 * Latches to `true` once the element is within `marginPx` of the viewport.
 *
 * Deliberately uses geometry checks rather than IntersectionObserver: Chrome
 * withholds IntersectionObserver callbacks while a tab is hidden, which left
 * pages permanently un-rendered when the app was opened in a background tab.
 * A rect check is synchronous and works regardless of tab visibility.
 *
 * The value only ever goes false -> true, so listeners detach after the first
 * hit and re-scrolling never tears down an already-rendered page.
 */
export function useNearViewport(
  ref: RefObject<HTMLElement | null>,
  marginPx: number = DEFAULT_MARGIN_PX,
): boolean {
  const [near, setNear] = useState(false);

  useEffect(() => {
    if (near) return;

    let frame = 0;

    const check = () => {
      frame = 0;
      const element = ref.current;
      if (!element) return;

      const rect = element.getBoundingClientRect();
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
      if (rect.bottom >= -marginPx && rect.top <= viewportHeight + marginPx) setNear(true);
    };

    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(check);
    };

    check();

    // Capture phase so scrolling any ancestor container is picked up.
    window.addEventListener('scroll', schedule, { passive: true, capture: true });
    window.addEventListener('resize', schedule, { passive: true });

    return () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule, { capture: true });
      window.removeEventListener('resize', schedule);
    };
  }, [marginPx, near, ref]);

  return near;
}
