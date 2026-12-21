export interface IssPosition {
  latitude: number;
  longitude: number;
  altitudeKm: number;
  timestamp: number;
  solarLatitude?: number;
  solarLongitude?: number;
}

export interface WhereTheIssPosition {
  altitude: number;
  latitude: number;
  longitude: number;
  timestamp: number;
  solar_lat?: number;
  solar_lon?: number;
}
