import { describe, expect, it } from 'vitest';

import { IssPosition } from '../../../core/models/iss-position.model';
import { IssPositionInterpolator } from './iss-position-interpolator';

function sample(
  timestamp: number,
  latitude: number,
  longitude: number,
  altitudeKm = 400
): IssPosition {
  return { timestamp, latitude, longitude, altitudeKm };
}

describe('IssPositionInterpolator', () => {
  it('returns no position before samples are available', () => {
    expect(new IssPositionInterpolator().getPositionAt(1_000)).toBeNull();
  });

  it('interpolates latitude, altitude, and timestamp between samples', () => {
    const interpolator = new IssPositionInterpolator();
    interpolator.addSample(sample(1_000, 10, 20, 400));
    interpolator.addSample(sample(1_010, 20, 20, 420));

    const position = interpolator.getPositionAt(1_010)!;

    expect(position.timestamp).toBe(1_005);
    expect(position.latitude).toBeCloseTo(15, 8);
    expect(position.longitude).toBeCloseTo(20, 8);
    expect(position.altitudeKm).toBe(410);
  });

  it('takes the short spherical route across the longitude dateline', () => {
    const interpolator = new IssPositionInterpolator();
    interpolator.addSample(sample(1_000, 0, 179));
    interpolator.addSample(sample(1_010, 0, -179));

    const position = interpolator.getPositionAt(1_010);

    expect(position).not.toBeNull();
    expect(Math.abs(position!.longitude)).toBeCloseTo(180, 8);
    expect(position!.latitude).toBeCloseTo(0, 8);
  });

  it('ignores duplicate and out-of-order timestamps', () => {
    const interpolator = new IssPositionInterpolator();
    interpolator.addSample(sample(1_000, 0, 0));
    interpolator.addSample(sample(1_010, 10, 20));
    interpolator.addSample(sample(1_010, 70, 80));
    interpolator.addSample(sample(1_005, -40, -60));

    expect(interpolator.getPositionAt(1_015)).toEqual(
      sample(1_010, 10, 20)
    );
  });

  it('validates samples and requested timestamps', () => {
    const interpolator = new IssPositionInterpolator();

    expect(() => interpolator.addSample(sample(1_000, 91, 0))).toThrow(RangeError);
    expect(() =>
      interpolator.addSample(sample(1_000, 0, 0, Number.NaN))
    ).toThrow(RangeError);
    expect(() => interpolator.getPositionAt(Number.NaN)).toThrow(RangeError);
    expect(() => interpolator.beginResumeTransition(Number.POSITIVE_INFINITY))
      .toThrow(RangeError);
  });

  it('blends smoothly from the last rendered position after a long pause', () => {
    const interpolator = new IssPositionInterpolator();
    interpolator.addSample(sample(1_000, 0, 0));
    interpolator.addSample(sample(1_010, 10, 0));
    const beforePause = interpolator.getPositionAt(1_010)!;

    interpolator.addSample(sample(1_060, 60, 0));
    interpolator.beginResumeTransition(2_000);

    const atResumeStart = interpolator.getPositionAt(2_000)!;
    const halfway = interpolator.getPositionAt(2_000.75)!;
    const afterResume = interpolator.getPositionAt(2_001.5)!;

    expect(atResumeStart.latitude).toBeCloseTo(beforePause.latitude, 8);
    expect(halfway.latitude).toBeGreaterThan(atResumeStart.latitude);
    expect(halfway.latitude).toBeLessThan(afterResume.latitude);
    expect(afterResume.latitude).toBeCloseTo(60, 8);
    expect(interpolator.getPositionAt(2_002)!.latitude).toBeCloseTo(60, 8);
  });
});
