import { describe, it, expect } from 'vitest';
import {
  parsePointTotal,
  submitReadiness,
  pendingButtonLabel
} from '../bracketSubmit.js';

describe('parsePointTotal', () => {
  it('reads a dot or a comma as the decimal mark', () => {
    expect(parsePointTotal('124.34')).toBe(124.34);
    expect(parsePointTotal('124,34')).toBe(124.34);
    expect(parsePointTotal(' 250 ')).toBe(250);
    expect(parsePointTotal(250)).toBe(250);
  });

  it('refuses anything that is not a positive number', () => {
    for (const raw of ['', '   ', '0', '-5', 'abc', '12abc', '1.2.3', null, undefined]) {
      expect(parsePointTotal(raw)).toBeNull();
    }
  });
});

describe('submitReadiness', () => {
  it('needs every matchup and the point total', () => {
    expect(submitReadiness({ picksCount: 20, totalMatchups: 20, pointTotal: '210' }).ready).toBe(true);
    expect(submitReadiness({ picksCount: 20, totalMatchups: 20, pointTotal: '' })).toEqual({
      ready: false,
      picksLeft: 0,
      needsTotal: true
    });
    expect(submitReadiness({ picksCount: 19, totalMatchups: 20, pointTotal: '210' }).picksLeft).toBe(1);
  });

  it('never labels the button "Select 0 More"', () => {
    expect(pendingButtonLabel({ picksLeft: 0, needsTotal: true })).toBe('Add Point Total');
    expect(pendingButtonLabel({ picksLeft: 2, needsTotal: true })).toBe('Select 2 More');
  });
});
