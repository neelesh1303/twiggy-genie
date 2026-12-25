import { config } from '../config.ts';
import type { Restaurant } from './types.ts';

export function istMinutes(now = new Date()): number {
  return (now.getUTCHours() * 60 + now.getUTCMinutes() + 330) % 1440;
}

/** Checks opening hours, including windows that cross midnight such as 18:00-02:00. */
export function withinHours(openHours: string, minute: number): boolean {
  const [from, to] = openHours.split('-').map((t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
  });
  return from <= to ? minute >= from && minute < to : minute >= from || minute < to;
}

export function acceptsOrders(r: Pick<Restaurant, 'is_open' | 'open_hours'>): boolean {
  return r.is_open && (!config.enforceOpenHours || withinHours(r.open_hours, istMinutes()));
}
