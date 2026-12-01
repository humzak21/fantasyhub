/**
 * The on-screen keyboard and the bars pinned to the bottom of the screen.
 *
 * iOS does not resize the page for its keyboard. It shrinks the *visual*
 * viewport and pans it over the *layout* viewport, which is what
 * `position: fixed` and `position: sticky` are measured against. So while a
 * field has focus, anything pinned to the bottom of the screen (the phone tab
 * bar, the pick'ems submit bar, the chat launcher) is pinned to a bottom edge
 * that is under the keyboard, and shows through it or around its accessory
 * bar. And since iOS 26 WebKit often leaves the visual viewport panned after
 * the keyboard has gone (`offsetTop` not back to 0, WebKit bug 300523, Apple
 * FB19889436), so those same bars draw part-way up the screen until something
 * scrolls.
 *
 * Two answers, installed once for the app (`installKeyboardViewportGuard`):
 *
 * - **While a field has the keyboard, the bottom bars are hidden.**
 *   `<html data-keyboard="open">`, which the `keyboard:` variant in
 *   globals.css reads. They are made `invisible`, not removed, so the sticky
 *   submit bar keeps its room and nothing under the field moves. It is decided
 *   by focus, not by measuring the viewport, so it is in place before the
 *   keyboard starts to rise, and only on a touch screen below `lg`, where
 *   those bars exist and a keyboard means the on-screen one.
 * - **When the keyboard has gone, a panned viewport is nudged back.** A
 *   one-pixel scroll and back makes WebKit lay the viewports out again. It is
 *   best effort, and harmless when there is nothing to fix: it runs only when
 *   the viewport is measurably still panned and the reader is not zoomed in.
 *
 * And one rule for components: **blur a field before removing it**
 * (`dismissKeyboard`). iOS leaves its keyboard accessory bar on screen when
 * the focused field is taken out of the page rather than blurred, which is
 * what closing the chat with the keyboard up did.
 */

/** Inputs that raise a keyboard or a picker wheel. Everything else is a tap. */
const NON_TEXT_INPUTS = new Set([
  'button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit',
]);

/** Does focusing this element bring up the on-screen keyboard? */
export function isTextEntry(el) {
  if (!el || typeof el !== 'object') return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return !el.disabled;
  if (tag === 'INPUT') return !el.disabled && !el.readOnly && !NON_TEXT_INPUTS.has(String(el.type || 'text').toLowerCase());
  return el.isContentEditable === true;
}

/** Below this, a panned or shrunken viewport is rounding, not a stuck keyboard. */
const STUCK_TOLERANCE_PX = 1;

/**
 * Is the visual viewport still panned or shrunk with no keyboard up? Not when
 * the reader has pinch-zoomed, where a pan is theirs and must be left alone.
 */
export function viewportIsStuck({ innerHeight, height, offsetTop = 0, scale = 1 }) {
  if (!innerHeight || !height) return false;
  if (scale > 1.01) return false;
  return offsetTop > STUCK_TOLERANCE_PX || innerHeight - height > STUCK_TOLERANCE_PX;
}

/** Blur the focused field, so iOS puts its keyboard and accessory bar away. */
export function dismissKeyboard(doc = typeof document !== 'undefined' ? document : null) {
  const el = doc?.activeElement;
  if (isTextEntry(el)) el.blur();
}

/** The widths and pointers where the bottom bars exist and a keyboard is on screen. */
export const KEYBOARD_MEDIA = '(pointer: coarse) and (max-width: 1023.98px)';

/** How long the keyboard takes to go, before the viewport is checked. */
const SETTLE_MS = 350;

/**
 * Wire the guard to the page. Returns the uninstall, for tests.
 */
export function installKeyboardViewportGuard(win = typeof window !== 'undefined' ? window : null) {
  if (!win?.document) return () => {};
  const doc = win.document;
  const root = doc.documentElement;
  const media = win.matchMedia ? win.matchMedia(KEYBOARD_MEDIA) : null;
  const vv = win.visualViewport;
  let timers = [];

  const keyboardUp = () => Boolean(media?.matches) && isTextEntry(doc.activeElement);

  const sync = () => {
    if (keyboardUp()) root.dataset.keyboard = 'open';
    else delete root.dataset.keyboard;
  };

  const repair = () => {
    if (!vv || keyboardUp()) return;
    if (!viewportIsStuck({ innerHeight: win.innerHeight, height: vv.height, offsetTop: vv.offsetTop, scale: vv.scale })) return;
    win.scrollBy(0, 1);
    win.scrollBy(0, -1);
  };

  // Once as the keyboard finishes going, and once more for a slow animation.
  const scheduleRepair = () => {
    timers.forEach((t) => win.clearTimeout(t));
    timers = [win.setTimeout(repair, SETTLE_MS), win.setTimeout(repair, SETTLE_MS * 2)];
  };

  const onFocusIn = () => sync();
  // `activeElement` is still the old field during focusout; read it after.
  const onFocusOut = () => win.setTimeout(() => { sync(); if (!keyboardUp()) scheduleRepair(); }, 0);
  const onResize = () => { if (!keyboardUp()) scheduleRepair(); };

  doc.addEventListener('focusin', onFocusIn);
  doc.addEventListener('focusout', onFocusOut);
  vv?.addEventListener('resize', onResize);
  media?.addEventListener?.('change', sync);
  sync();

  return () => {
    doc.removeEventListener('focusin', onFocusIn);
    doc.removeEventListener('focusout', onFocusOut);
    vv?.removeEventListener('resize', onResize);
    media?.removeEventListener?.('change', sync);
    timers.forEach((t) => win.clearTimeout(t));
    delete root.dataset.keyboard;
  };
}
