import * as React from 'react';

/** Below this, a shorter screen is browser chrome moving, not a keyboard. */
const KEYBOARD_MIN_PX = 80;

/** The gap left above a sheet that fills what the keyboard leaves. */
export const KEYBOARD_TOP_GAP_PX = 8;

/**
 * Where the on-screen keyboard leaves room for a bottom sheet. Pure, so the
 * arithmetic is tested without a phone.
 *
 * iOS has done this two ways, and both are live:
 *
 * - **The layout viewport shrinks** (iOS 27 Safari, measured in the
 *   Simulator): `innerHeight` drops from 714 to 384 with the keyboard, the
 *   visual viewport is the same 384, and a `bottom: 0` sheet already sits on
 *   the keyboard. What it needs is a height: `85dvh` does not shrink for a
 *   keyboard, so a 607px sheet in a 384px viewport ran 223px off the top of
 *   the screen. `offsetTop` meanwhile read 330 with nothing panned, so it
 *   cannot be trusted here.
 * - **Only the visual viewport shrinks** (earlier iOS): `innerHeight` stays
 *   put and Safari pans a shorter visual viewport over the page, so the sheet
 *   is lifted by whatever lies below the visible strip,
 *   `innerHeight - offsetTop - height`, clamped to the room the strip has to
 *   pan in so a wrong `offsetTop` can never push it off the screen.
 *
 * Either way the keyboard is "the screen got shorter than it was":
 * `fullHeight` is the tallest the viewport has been while the sheet was open.
 * Android Chrome resizes the layout viewport too, and gets the first case.
 *
 * @returns {{ bottom: number, height: number } | null} null with no keyboard
 */
export function keyboardFrame({ innerHeight, viewportHeight, viewportOffsetTop = 0, fullHeight = innerHeight }) {
  if (!innerHeight || !viewportHeight) return null;
  const visible = Math.min(innerHeight, viewportHeight);
  if (Math.max(fullHeight, innerHeight) - visible < KEYBOARD_MIN_PX) return null;
  const panRoom = Math.max(0, innerHeight - viewportHeight);
  const lifted = innerHeight - viewportOffsetTop - viewportHeight;
  return {
    bottom: Math.round(Math.min(panRoom, Math.max(0, lifted))),
    height: Math.max(0, Math.round(visible - KEYBOARD_TOP_GAP_PX)),
  };
}

/**
 * The keyboard's frame while `active`, following the viewport's resizes and
 * pans, read once per animation frame so a burst of events during the
 * keyboard's slide is one layout. Null when inactive, when no keyboard is up,
 * or where the browser has no `visualViewport`.
 */
export function useKeyboardFrame(active) {
  const [frame, setFrame] = React.useState(null);

  React.useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !vv) {
      setFrame(null);
      return undefined;
    }
    // The sheet opens with the keyboard down (it never autofocuses on a
    // phone), so the first reading is the full screen. A rotation resets it.
    let fullHeight = Math.max(window.innerHeight, vv.height);
    let width = window.innerWidth;
    let raf = 0;
    const measure = () => {
      raf = 0;
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        fullHeight = 0;
      }
      fullHeight = Math.max(fullHeight, window.innerHeight);
      const next = keyboardFrame({
        innerHeight: window.innerHeight,
        viewportHeight: vv.height,
        viewportOffsetTop: vv.offsetTop,
        fullHeight,
      });
      setFrame((prev) => (prev?.bottom === next?.bottom && prev?.height === next?.height ? prev : next));
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(measure);
    };
    measure();
    vv.addEventListener('resize', schedule);
    vv.addEventListener('scroll', schedule);
    window.addEventListener('resize', schedule);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      vv.removeEventListener('resize', schedule);
      vv.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [active]);

  return frame;
}
