// Pure helpers for WGS84 validation and optional external Google Maps URLs (Stage 2).
// Sends ONLY confirmed decimal-degree latitude and longitude — never notes, names, IDs or tokens.

export function isValidWgs84(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

export function googleMapsPinUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    api: '1',
    query: `${lat},${lon}`,
  });
  return `https://www.google.com/maps/search/?${params.toString()}`;
}

export function googleMapsSatelliteUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    api: '1',
    map_action: 'map',
    center: `${lat},${lon}`,
    zoom: '18',
    basemap: 'satellite',
  });
  return `https://www.google.com/maps/@?${params.toString()}`;
}
