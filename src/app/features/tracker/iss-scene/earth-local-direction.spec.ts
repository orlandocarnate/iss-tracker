import { describe, expect, it } from 'vitest';

import { toEarthLocalDirection } from './earth-local-direction';

describe('toEarthLocalDirection', () => {
  it('maps equatorial coordinates into the shader local frame', () => {
    expect(toEarthLocalDirection(0, 0)).toEqual([-1, 0, 0]);

    const quarterTurn = toEarthLocalDirection(0, 90);
    expect(quarterTurn[0]).toBeCloseTo(0, 12);
    expect(quarterTurn[1]).toBeCloseTo(0, 12);
    expect(quarterTurn[2]).toBeCloseTo(1, 12);
  });

  it('maps the poles and wraps solar longitudes', () => {
    const northPole = toEarthLocalDirection(90, 0);
    expect(northPole[0]).toBeCloseTo(0, 12);
    expect(northPole[1]).toBeCloseTo(1, 12);
    expect(northPole[2]).toBeCloseTo(0, 12);
    expect(toEarthLocalDirection(0, 450)).toEqual(toEarthLocalDirection(0, 90));
  });
});
