/**
 * Where a bottom sheet sits while the on-screen keyboard is up. iOS either
 * shrinks the layout viewport (iOS 27) or keeps it and pans a shorter visual
 * viewport (earlier); the sheet has to fit what is left either way.
 */

import { describe, it, expect } from 'vitest';
import { keyboardFrame, KEYBOARD_TOP_GAP_PX } from '../use-keyboard-frame.js';

describe('keyboardFrame', () => {
  it('is null with no keyboard, or only browser chrome moving', () => {
    expect(keyboardFrame({ innerHeight: 667, viewportHeight: 667 })).toBeNull();
    expect(keyboardFrame({ innerHeight: 667, viewportHeight: 620 })).toBeNull();
    expect(keyboardFrame({ innerHeight: 620, viewportHeight: 620, fullHeight: 667 })).toBeNull();
    expect(keyboardFrame({ innerHeight: 0, viewportHeight: 0 })).toBeNull();
  });

  describe('when the keyboard shrinks the layout viewport (iOS 27)', () => {
    // Measured in iOS 27 Safari: 714 tall, 384 with the keyboard, and an
    // offsetTop of 330 with nothing panned.
    const measured = { innerHeight: 384, viewportHeight: 384, viewportOffsetTop: 330, fullHeight: 714 };

    it('is a keyboard, though the two viewports agree', () => {
      expect(keyboardFrame(measured)).not.toBeNull();
    });

    it('stays on the bottom edge and fits in what is left, ignoring offsetTop', () => {
      expect(keyboardFrame(measured)).toEqual({ bottom: 0, height: 384 - KEYBOARD_TOP_GAP_PX });
    });
  });

  describe('when only the visual viewport shrinks (earlier iOS)', () => {
    it('sits on the keyboard and fits in what it leaves', () => {
      expect(keyboardFrame({ innerHeight: 667, viewportHeight: 360, viewportOffsetTop: 0 }))
        .toEqual({ bottom: 307, height: 360 - KEYBOARD_TOP_GAP_PX });
    });

    it('follows the strip Safari has panned to', () => {
      // Panned up 200px: the visible strip is 200..560, so 107px lie below it.
      expect(keyboardFrame({ innerHeight: 667, viewportHeight: 360, viewportOffsetTop: 200 }))
        .toEqual({ bottom: 107, height: 360 - KEYBOARD_TOP_GAP_PX });
    });

    it('never lifts below the bottom or past the room the strip has to pan in', () => {
      expect(keyboardFrame({ innerHeight: 667, viewportHeight: 360, viewportOffsetTop: 400 }).bottom).toBe(0);
      expect(keyboardFrame({ innerHeight: 667, viewportHeight: 360, viewportOffsetTop: -500 }).bottom).toBe(307);
    });
  });
});
