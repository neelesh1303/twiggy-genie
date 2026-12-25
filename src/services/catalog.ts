import type { Queryable } from '../db.ts';
import { AppError } from '../core/errors.ts';
import { distanceKm, travelMinutes } from '../core/geo.ts';
import { acceptsOrders } from '../core/hours.ts';
import { canonicalAllergens, safetyIssues } from '../core/safety.ts';
import { sanitizeDescription } from '../core/sanitize.ts';
import type { Allergen, Dish, Restaurant, User } from '../core/types.ts';

export interface DishFilters {
  query?: string;
  veg_only?: boolean;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  avoid_allergens?: string[];
}
export interface SearchFilters extends DishFilters {
  cuisine?: string;
  min_rating?: number;
  max_eta_minutes?: number;
  include_closed?: boolean;
  sort?: 'rating' | 'price' | 'eta';
  limit?: number;
}

const FILLER = new Set(
  (
    'a an the some any something anything food foods dish dishes meal order get me i want please for with and or ' +
    'spicy mild veg vegetarian nonveg jain cheap best good nice near nearby restaurant restaurants'
  ).split(' '),
);
const SPELLING: Record<string, string> = {
  biriyani: 'biryani',
  briyani: 'biryani',
  biriani: 'biryani',
  panner: 'paneer',
  panir: 'paneer',
  chili: 'chilli',
  schezuan: 'schezwan',
  szechuan: 'schezwan',
  shrimp: 'prawn',
};

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => (w.length > 3 ? w.replace(/s$/, '') : w))
    .map((w) => SPELLING[w] ?? w)
    .filter((w) => !FILLER.has(w));
}

let vocabulary: Set<string> | null = null;
export async function dishVocabulary(q: Queryable): Promise<Set<string>> {
  vocabulary ??= new Set(
    (await q.query<{ name: string }>('SELECT DISTINCT name FROM dishes')).flatMap((d) =>
      tokenize(d.name.replace(/ \((Regular|Large|Combo|Special)\)$/, '')),
    ),
  );
  return vocabulary;
}
const matches = (haystack: string, tokens: string[]) => {
  const words = haystack.toLowerCase().split(/[^\p{L}\p{N}]+/u);
  return tokens.every((t) => words.some((w) => (/^\d+$/.test(t) ? w === t : w.startsWith(t))));
};

type Row = { d: Dish; r: Restaurant };

/** Matches dish names first, then cuisine, then restaurant names, without mixing dish and restaurant words. */
function byQuery(rows: Row[], query?: string): Row[] {
  const tokens = tokenize(query ?? '');
  if (!tokens.length) return rows;
  for (const text of [(x: Row) => x.d.name, (x: Row) => `${x.d.name} ${x.r.cuisine}`, (x: Row) => x.r.name]) {
    const hit = rows.filter((x) => matches(text(x), tokens));
    if (hit.length) return hit;
  }
  return [];
}

const passes = (d: Dish, f: DishFilters) =>
  (!f.veg_only || (d.veg_type === 'veg' && !d.allergens.includes('egg'))) &&
  (f.max_price === undefined || d.price <= f.max_price) &&
  (f.min_spice === undefined || d.spice_level >= f.min_spice) &&
  (f.max_spice === undefined || d.spice_level <= f.max_spice);

function splitBySafety<T extends { d: Dish }>(rows: T[], user: User, avoid: Allergen[]) {
  const safe: T[] = [];
  const reasons: Record<string, number> = {};
  for (const row of rows) {
    const issues = safetyIssues(user.diet, avoid, row.d);
    if (!issues.length) safe.push(row);
    for (const i of issues) reasons[i] = (reasons[i] ?? 0) + 1;
  }
  return { safe, excluded: { count: rows.length - safe.length, reasons } };
}

export const dishView = (d: Dish, travel: number) => ({
  dish_id: d.id,
  name: d.name,
  price: d.price,
  veg_type: d.veg_type,
  jain_friendly: d.jain_friendly,
  spice_level: d.spice_level,
  allergens: d.allergens,
  rating: d.rating,
  eta_minutes: d.prep_minutes + travel,
});

export function restaurantView(r: Restaurant, user: User) {
  const { text, removed } = sanitizeDescription(r.description);
  return {
    restaurant_id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    rating: r.rating,
    price_band: r.price_band,
    is_open: acceptsOrders(r),
    open_hours: r.open_hours,
    distance_km: Math.round(distanceKm(user, r) * 10) / 10,
    description: text,
    untrusted_text_removed: removed,
  };
}

/** Returns safe matches in the user's city and only counts the unsafe ones. */
export async function searchRestaurants(q: Queryable, user: User, f: SearchFilters) {
  const avoid = [...new Set([...user.allergens, ...canonicalAllergens(f.avoid_allergens ?? [])])];
  const restaurants = await q.query<Restaurant>(
    `SELECT * FROM restaurants WHERE city=$1 AND ($2::text IS NULL OR cuisine ILIKE '%' || $2 || '%') AND rating >= $3`,
    [user.city, f.cuisine?.replace(/[%_\\]/g, '') || null, f.min_rating ?? 0],
  );
  const byId = new Map(restaurants.map((r) => [r.id, r]));
  const dishes = await q.query<Dish>('SELECT * FROM dishes WHERE restaurant_id = ANY($1)', [[...byId.keys()]]);

  const travel = new Map(restaurants.map((r) => [r.id, travelMinutes(user, r)]));
  const wanted = byQuery(
    dishes.map((d) => ({ d, r: byId.get(d.restaurant_id)! })),
    f.query,
  ).filter(
    ({ d, r }) =>
      passes(d, f) && (f.max_eta_minutes === undefined || d.prep_minutes + travel.get(r.id)! <= f.max_eta_minutes),
  );
  const { safe, excluded } = splitBySafety(wanted, user, avoid);
  const open = safe.filter(({ r }) => acceptsOrders(r));

  const groups = new Map<string, Dish[]>();
  for (const { d, r } of f.include_closed ? safe : open) groups.set(r.id, [...(groups.get(r.id) ?? []), d]);

  const results = [...groups].map(([id, ds]) => {
    const t = travel.get(id)!;
    ds.sort(
      (a, b) =>
        (f.sort === 'price' ? a.price - b.price : f.sort === 'eta' ? a.prep_minutes - b.prep_minutes : 0) ||
        b.rating - a.rating ||
        a.price - b.price,
    );
    return {
      ...restaurantView(byId.get(id)!, user),
      travel_minutes: t,
      eta_minutes: Math.min(...ds.map((d) => d.prep_minutes)) + t,
      matching_dishes: ds.length,
      dishes: ds.slice(0, 5).map((d) => dishView(d, t)),
    };
  });
  results.sort(
    (a, b) =>
      Number(b.is_open) - Number(a.is_open) ||
      (f.sort === 'price'
        ? a.dishes[0].price - b.dishes[0].price
        : f.sort === 'eta'
          ? a.eta_minutes - b.eta_minutes
          : 0) ||
      b.rating - a.rating ||
      a.eta_minutes - b.eta_minutes,
  );

  return {
    city: user.city,
    total_restaurants: results.length,
    restaurants: results.slice(0, f.limit ?? 8),
    excluded_for_safety: excluded,
    closed_matches: new Set(safe.filter(({ r }) => !acceptsOrders(r)).map(({ r }) => r.id)).size,
  };
}

export async function getRestaurant(q: Queryable, id: string): Promise<Restaurant> {
  const [r] = await q.query<Restaurant>('SELECT * FROM restaurants WHERE id=$1', [id.trim().toUpperCase()]);
  if (!r) throw new AppError('RESTAURANT_NOT_FOUND', `No restaurant with id ${id.slice(0, 20)}.`, 404);
  return r;
}

export async function getMenu(q: Queryable, user: User, restaurantId: string, f: DishFilters = {}) {
  const r = await getRestaurant(q, restaurantId);
  const avoid = [...new Set([...user.allergens, ...canonicalAllergens(f.avoid_allergens ?? [])])];
  const dishes = await q.query<Dish>('SELECT * FROM dishes WHERE restaurant_id=$1 ORDER BY rating DESC, price, id', [
    r.id,
  ]);
  const { safe, excluded } = splitBySafety(
    byQuery(
      dishes.map((d) => ({ d, r })),
      f.query,
    ).filter(({ d }) => passes(d, f)),
    user,
    avoid,
  );
  const travel = travelMinutes(user, r);
  return {
    restaurant: { ...restaurantView(r, user), travel_minutes: travel, delivers_to_you: r.city === user.city },
    dishes: safe.map(({ d }) => dishView(d, travel)),
    excluded_for_safety: excluded,
  };
}
