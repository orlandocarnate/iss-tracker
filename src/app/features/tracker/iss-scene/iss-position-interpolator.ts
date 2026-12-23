import { IssPosition } from "../../../core/models/iss-position.model";

const POSITION_DELAY_SECONDS = 5;
const RESUME_TRANSITION_SECONDS = 1.5;
const NEAR_IDENTICAL_DOT = 0.9995;
const NEAR_ANTIPODAL_DOT = -0.9995;

interface UnitVector {
  x: number;
  y: number;
  z: number;
}

export class IssPositionInterpolator {
  private readonly samples: IssPosition[] = [];
  private lastPosition?: IssPosition;
  private resumeStartPosition?: IssPosition;
  private resumeStartedAt?: number;

  addSample(sample: IssPosition): void {
    if (
      !Number.isFinite(sample.latitude) ||
      sample.latitude < -90 ||
      sample.latitude > 90 ||
      !Number.isFinite(sample.longitude) ||
      !Number.isFinite(sample.altitudeKm) ||
      !Number.isFinite(sample.timestamp)
    ) {
      throw new RangeError(
        "ISS interpolation requires finite, valid position samples.",
      );
    }

    const latest = this.samples.at(-1);
    if (latest && sample.timestamp <= latest.timestamp) {
      return;
    }

    this.samples.push({ ...sample });
  }

  beginResumeTransition(timestamp: number): void {
    if (!Number.isFinite(timestamp)) {
      throw new RangeError("ISS interpolation requires a finite timestamp.");
    }

    if (this.lastPosition) {
      this.resumeStartPosition = { ...this.lastPosition };
      this.resumeStartedAt = timestamp;
    }
  }

  getPositionAt(timestamp: number): IssPosition | null {
    if (!Number.isFinite(timestamp)) {
      throw new RangeError("ISS interpolation requires a finite timestamp.");
    }

    const latest = this.samples.at(-1);
    const earliest = this.samples[0];
    if (!latest || !earliest) {
      return null;
    }

    const positionTimestamp = Math.min(
      latest.timestamp,
      Math.max(earliest.timestamp, timestamp - POSITION_DELAY_SECONDS),
    );
    const targetPosition = this.interpolateAt(positionTimestamp);
    let position = targetPosition;

    if (this.resumeStartPosition && this.resumeStartedAt !== undefined) {
      const progress = clamp(
        (timestamp - this.resumeStartedAt) / RESUME_TRANSITION_SECONDS,
        0,
        1,
      );
      const easedProgress = progress * progress * (3 - 2 * progress);
      const blendedTimestamp =
        this.resumeStartPosition.timestamp +
        (targetPosition.timestamp - this.resumeStartPosition.timestamp) *
          easedProgress;
      position = this.interpolatePositions(
        this.resumeStartPosition,
        targetPosition,
        easedProgress,
        blendedTimestamp,
      );

      if (progress === 1) {
        this.resumeStartPosition = undefined;
        this.resumeStartedAt = undefined;
      }
    }

    this.lastPosition = { ...position };
    this.discardConsumedSamples(positionTimestamp);
    return position;
  }

  private interpolateAt(timestamp: number): IssPosition {
    const nextIndex = this.samples.findIndex(
      (sample) => sample.timestamp >= timestamp,
    );
    if (nextIndex === -1) {
      return { ...this.samples.at(-1)! };
    }
    if (nextIndex === 0) {
      return { ...this.samples[0] };
    }

    const start = this.samples[nextIndex - 1];
    const end = this.samples[nextIndex];
    const duration = end.timestamp - start.timestamp;
    if (duration <= 0) {
      return { ...start };
    }

    const fraction = clamp((timestamp - start.timestamp) / duration, 0, 1);
    return this.interpolatePositions(start, end, fraction, timestamp);
  }

  private interpolatePositions(
    start: IssPosition,
    end: IssPosition,
    fraction: number,
    timestamp: number,
  ): IssPosition {
    if (fraction === 0) {
      return { ...start, timestamp };
    }
    if (fraction === 1) {
      return { ...end, timestamp };
    }

    const direction = this.interpolateDirection(
      this.toUnitVector(start),
      this.toUnitVector(end),
      fraction,
    );

    return {
      latitude: (Math.asin(clamp(direction.y, -1, 1)) * 180) / Math.PI,
      longitude: (Math.atan2(direction.z, direction.x) * 180) / Math.PI,
      altitudeKm:
        start.altitudeKm + (end.altitudeKm - start.altitudeKm) * fraction,
      timestamp,
    };
  }

  private interpolateDirection(
    start: UnitVector,
    end: UnitVector,
    fraction: number,
  ): UnitVector {
    const dot = clamp(
      start.x * end.x + start.y * end.y + start.z * end.z,
      -1,
      1,
    );
    if (dot > NEAR_IDENTICAL_DOT) {
      return normalize({
        x: start.x + (end.x - start.x) * fraction,
        y: start.y + (end.y - start.y) * fraction,
        z: start.z + (end.z - start.z) * fraction,
      });
    }

    if (dot < NEAR_ANTIPODAL_DOT) {
      const reference =
        Math.abs(start.x) < 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
      const perpendicular = normalize({
        x: start.y * reference.z - start.z * reference.y,
        y: start.z * reference.x - start.x * reference.z,
        z: start.x * reference.y - start.y * reference.x,
      });
      return normalize({
        x:
          start.x * Math.cos(Math.PI * fraction) +
          perpendicular.x * Math.sin(Math.PI * fraction),
        y:
          start.y * Math.cos(Math.PI * fraction) +
          perpendicular.y * Math.sin(Math.PI * fraction),
        z:
          start.z * Math.cos(Math.PI * fraction) +
          perpendicular.z * Math.sin(Math.PI * fraction),
      });
    }

    const angle = Math.acos(dot);
    const sine = Math.sin(angle);
    const startWeight = Math.sin((1 - fraction) * angle) / sine;
    const endWeight = Math.sin(fraction * angle) / sine;
    return normalize({
      x: start.x * startWeight + end.x * endWeight,
      y: start.y * startWeight + end.y * endWeight,
      z: start.z * startWeight + end.z * endWeight,
    });
  }

  private toUnitVector(position: IssPosition): UnitVector {
    const latitude = (position.latitude * Math.PI) / 180;
    const longitude = (position.longitude * Math.PI) / 180;
    const latitudeScale = Math.cos(latitude);
    return {
      x: latitudeScale * Math.cos(longitude),
      y: Math.sin(latitude),
      z: latitudeScale * Math.sin(longitude),
    };
  }

  private discardConsumedSamples(timestamp: number): void {
    const nextIndex = this.samples.findIndex(
      (sample) => sample.timestamp > timestamp,
    );
    const consumedCount =
      nextIndex === -1 ? this.samples.length - 1 : nextIndex - 1;
    if (consumedCount > 0) {
      this.samples.splice(0, consumedCount);
    }
  }
}

function normalize(vector: UnitVector): UnitVector {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  return {
    x: vector.x / length,
    y: vector.y / length,
    z: vector.z / length,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
