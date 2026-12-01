/**
 * The bottom bars and the phone keyboard. jsdom has no keyboard and no visual
 * viewport, so the rules are tested as functions and the guard against a
 * stubbed `matchMedia` and `visualViewport`.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { dismissKeyboard, installKeyboardViewportGuard, isTextEntry, viewportIsStuck } from '../keyboardViewport.js';

const make = (html) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  return host.firstElementChild;
};

afterEach(() => {
  document.body.innerHTML = '';
  delete document.documentElement.dataset.keyboard;
  vi.useRealTimers();
});

describe('isTextEntry', () => {
  it('is a field the keyboard types into', () => {
    expect(isTextEntry(make('<input />'))).toBe(true);
    expect(isTextEntry(make('<input type="search" />'))).toBe(true);
    expect(isTextEntry(make('<textarea></textarea>'))).toBe(true);
    expect(isTextEntry(make('<select><option>a</option></select>'))).toBe(true);
  });

  it('is not a tap control, a disabled field or a read-only one', () => {
    expect(isTextEntry(make('<input type="checkbox" />'))).toBe(false);
    expect(isTextEntry(make('<input type="radio" />'))).toBe(false);
    expect(isTextEntry(make('<input type="submit" />'))).toBe(false);
    expect(isTextEntry(make('<input disabled />'))).toBe(false);
    expect(isTextEntry(make('<input readonly />'))).toBe(false);
    expect(isTextEntry(make('<button>Go</button>'))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});

describe('viewportIsStuck', () => {
  it('is false when the visual viewport is the page', () => {
    expect(viewportIsStuck({ innerHeight: 800, height: 800, offsetTop: 0 })).toBe(false);
  });

  it('is true when iOS left it panned or short after the keyboard went', () => {
    expect(viewportIsStuck({ innerHeight: 800, height: 800, offsetTop: 310 })).toBe(true);
    expect(viewportIsStuck({ innerHeight: 800, height: 776, offsetTop: 0 })).toBe(true);
  });

  it('leaves a pinch-zoomed reader alone', () => {
    expect(viewportIsStuck({ innerHeight: 800, height: 400, offsetTop: 200, scale: 2 })).toBe(false);
  });
});

describe('dismissKeyboard', () => {
  it('blurs a focused field and nothing else', () => {
    const input = make('<input />');
    input.focus();
    dismissKeyboard();
    expect(document.activeElement).not.toBe(input);

    const button = make('<button>Go</button>');
    button.focus();
    dismissKeyboard();
    expect(document.activeElement).toBe(button);
  });
});

describe('installKeyboardViewportGuard', () => {
  const fakeWindow = ({ coarse = true, viewport } = {}) => {
    const listeners = {};
    const vv = viewport && {
      ...viewport,
      addEventListener: (type, fn) => { listeners[type] = fn; },
      removeEventListener: () => {},
    };
    return {
      win: {
        document,
        innerHeight: 800,
        visualViewport: vv,
        matchMedia: () => ({ matches: coarse, addEventListener: () => {}, removeEventListener: () => {} }),
        setTimeout: (fn, ms) => setTimeout(fn, ms),
        clearTimeout: (t) => clearTimeout(t),
        scrollBy: vi.fn(),
      },
      listeners,
    };
  };

  it('marks the page while a field has the keyboard on a phone', () => {
    vi.useFakeTimers();
    const { win } = fakeWindow();
    const uninstall = installKeyboardViewportGuard(win);
    const input = make('<input />');

    input.focus();
    expect(document.documentElement.dataset.keyboard).toBe('open');

    input.blur();
    vi.runOnlyPendingTimers();
    expect(document.documentElement.dataset.keyboard).toBeUndefined();
    uninstall();
  });

  it('leaves a desktop alone', () => {
    const { win } = fakeWindow({ coarse: false });
    const uninstall = installKeyboardViewportGuard(win);
    make('<input />').focus();
    expect(document.documentElement.dataset.keyboard).toBeUndefined();
    uninstall();
  });

  it('nudges a viewport left panned once the keyboard has gone', () => {
    vi.useFakeTimers();
    const { win } = fakeWindow({ viewport: { height: 800, offsetTop: 300, scale: 1 } });
    const uninstall = installKeyboardViewportGuard(win);
    const input = make('<input />');
    input.focus();
    input.blur();
    vi.runAllTimers();
    expect(win.scrollBy).toHaveBeenCalledWith(0, 1);
    expect(win.scrollBy).toHaveBeenCalledWith(0, -1);
    uninstall();
  });

  it('does not scroll a viewport that came back on its own', () => {
    vi.useFakeTimers();
    const { win } = fakeWindow({ viewport: { height: 800, offsetTop: 0, scale: 1 } });
    const uninstall = installKeyboardViewportGuard(win);
    const input = make('<input />');
    input.focus();
    input.blur();
    vi.runAllTimers();
    expect(win.scrollBy).not.toHaveBeenCalled();
    uninstall();
  });
});
