export const CITIES: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const ROAD_FACTOR = 1.3;
const RIDER_KMPH = 25;

export function canonicalCity(input: string): string | null {
  const s = input.trim().toLowerCase();
  const alias: Record<string, string> = {
    bangalore: 'Bengaluru',
    'new delhi': 'Delhi',
    bombay: 'Mumbai',
    madras: 'Chennai',
  };
  return alias[s] ?? Object.keys(CITIES).find((c) => c.toLowerCase() === s) ?? null;
}

type Point = { lat: number; lng: number };

export function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export const travelMinutes = (a: Point, b: Point) => Math.ceil((distanceKm(a, b) * ROAD_FACTOR * 60) / RIDER_KMPH);
