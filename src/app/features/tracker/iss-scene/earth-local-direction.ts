export type EarthLocalDirection = [x: number, y: number, z: number];

export function toEarthLocalDirection(
  latitudeDegrees: number,
  longitudeDegrees: number
): EarthLocalDirection {
  const latitude = (latitudeDegrees * Math.PI) / 180;
  const longitude = (((longitudeDegrees % 360) + 360) % 360 * Math.PI) / 180;
  const latitudeScale = Math.cos(latitude);

  return [
    -latitudeScale * Math.cos(longitude),
    Math.sin(latitude),
    latitudeScale * Math.sin(longitude)
  ];
}
