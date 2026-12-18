// Coarse lat/lon -> agro-ecological zone lookup for Nigeria (MVP).
// Latitude bands only. Real zone boundaries are irregular, so this is a
// placeholder until iLead's field team or an agronomist supplies better ones.

export type Zone = "north" | "middle_belt" | "south";

export const ZONE_LABELS: Record<Zone, string> = {
  north: "Northern savanna (Sudan/Sahel)",
  middle_belt: "Middle Belt (Guinea savanna)",
  south: "Southern forest and coast",
};

// Rough bounding box of Nigeria.
const NIGERIA = { minLat: 4.2, maxLat: 13.9, minLon: 2.6, maxLon: 14.7 };

export function isInNigeria(lat: number, lon: number): boolean {
  return (
    lat >= NIGERIA.minLat &&
    lat <= NIGERIA.maxLat &&
    lon >= NIGERIA.minLon &&
    lon <= NIGERIA.maxLon
  );
}

export function getZone(lat: number, lon: number): Zone {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error("Latitude and longitude must be numbers.");
  }
  if (!isInNigeria(lat, lon)) {
    throw new Error("Location is outside Nigeria. Sowcast MVP covers Nigeria only.");
  }
  if (lat >= 10) return "north";
  if (lat >= 7.5) return "middle_belt";
  return "south";
}
