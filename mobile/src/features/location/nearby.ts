export type RiderCoordinates = Readonly<{
  latitude: number;
  longitude: number;
}>;

export function validCoordinates({ latitude, longitude }: RiderCoordinates) {
  return (
    Number.isFinite(latitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    Number.isFinite(longitude) &&
    longitude >= -180 &&
    longitude <= 180
  );
}

export function nearbyQuery(coordinates: RiderCoordinates | null | undefined) {
  if (!coordinates || !validCoordinates(coordinates)) return undefined;

  return {
    near_latitude: Number(coordinates.latitude.toFixed(2)) || 0,
    near_longitude: Number(coordinates.longitude.toFixed(2)) || 0,
    radius_km: 30,
  };
}
