import { istMinutes } from '../core/hours.ts';
import type { User } from '../core/types.ts';

const cache = new Map<string, { at: number; value: { temp: number; rain: boolean } | null }>();

async function weather(city: string, at: { lat: number; lng: number }) {
  const hit = cache.get(city);
  if (hit && Date.now() - hit.at < 30 * 60000) return hit.value;
  let value: { temp: number; rain: boolean } | null = null;
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${at.lat}&longitude=${at.lng}&current=temperature_2m,precipitation`;
    const { current } = (await (await fetch(url, { signal: AbortSignal.timeout(2500) })).json()) as any;
    value = { temp: current.temperature_2m, rain: current.precipitation > 0 };
  } catch {}
  cache.set(city, { at: Date.now(), value });
  return value;
}

export async function suggestions(user: User, centre: { lat: number; lng: number }, now = new Date()) {
  const hour = Math.floor(istMinutes(now) / 60);
  const [slot, ideas] =
    hour < 11
      ? ['breakfast', ['idli sambar', 'masala dosa under 300']]
      : hour < 16
        ? ['lunch', ['a light healthy lunch', 'north indian under 350']]
        : hour < 19
          ? ['evening snack', ['street food under 200', 'something sweet under 250']]
          : hour < 23
            ? ['dinner', ['something spicy under 300', 'dal makhani']]
            : ['late night', ['a dessert under 300', 'something quick in 35 minutes']];
  const w = await weather(user.city, centre);
  const byWeather = w?.rain
    ? 'spicy street food for the rain'
    : w && w.temp >= 32
      ? 'something mild and light'
      : w && w.temp <= 18
        ? 'something hot and spicy'
        : null;
  return { slot, weather: w, prompts: [...(byWeather ? [byWeather] : []), ...ideas] };
}
