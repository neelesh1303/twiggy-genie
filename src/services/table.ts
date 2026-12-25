import type { Db, Queryable } from '../db.ts';
import { AppError } from '../core/errors.ts';
import { travelMinutes } from '../core/geo.ts';
import { acceptsOrders } from '../core/hours.ts';
import { canonicalAllergens, safetyIssues } from '../core/safety.ts';
import type { Allergen, Diet, Dish, Restaurant, User } from '../core/types.ts';
import { addDish, emptyCart, lockCart, viewCart } from './cart.ts';
import { dishView } from './catalog.ts';

export interface Person {
  name: string;
  diet?: Diet;
  avoid_allergens?: string[];
  min_spice?: number;
  max_spice?: number;
  max_price?: number;
}
export interface TableRequest {
  people: Person[];
  my_preferences?: Omit<Person, 'name' | 'diet'>;
  avoid_allergens?: string[];
  cuisine?: string;
  max_total?: number;
  max_eta_minutes?: number;
}
export interface Meal extends Pick<Person, 'name' | 'diet' | 'avoid_allergens'> {
  dish_id: string;
}
type Guest = Person & { diet: Diet; avoid: Allergen[] };

const MAX_PLANS = 3;
const appeal = (d: Dish) => d.rating - (/\((Large|Combo)\)/.test(d.name) ? 0.2 : 0);
const sum = (dishes: Dish[]) => dishes.reduce((s, d) => s + d.price, 0);

const fits = (d: Dish, g: Guest) =>
  !safetyIssues(g.diet, g.avoid, d).length &&
  d.spice_level >= (g.min_spice ?? 0) &&
  d.spice_level <= (g.max_spice ?? 5) &&
  d.price <= (g.max_price ?? Infinity);

/** Starts with the best dish for each person, then swaps to cheaper ones until the total fits the limit. */
function assign(choices: Dish[][], limit: number): Dish[] | null {
  const picks = choices.map((c) => c[0]);
  while (sum(picks) > limit) {
    let best: { who: number; dish: Dish; cost: number } | null = null;
    choices.forEach((dishes, who) => {
      for (const dish of dishes) {
        const saved = picks[who].price - dish.price;
        if (saved <= 0) continue;
        const cost = (appeal(picks[who]) - appeal(dish)) / saved;
        if (!best || cost < best.cost) best = { who, dish, cost };
      }
    });
    if (!best) return null;
    const { who, dish } = best as { who: number; dish: Dish };
    picks[who] = dish;
  }
  return picks;
}

/** Finds restaurants where every person gets a dish that is safe for them, and puts the plan with the best lowest-rated dish first. */
export async function planGroupMeal(q: Queryable, user: User, req: TableRequest) {
  const shared = [...new Set([...user.allergens, ...canonicalAllergens(req.avoid_allergens ?? [])])];
  const guests: Guest[] = [{ ...req.my_preferences, name: user.name }, ...req.people].map((p, i) => ({
    ...p,
    diet: i === 0 ? user.diet : (p.diet ?? 'nonveg'),
    avoid: canonicalAllergens(p.avoid_allergens ?? []),
  }));
  const rows = await q.query<Restaurant>(
    `SELECT * FROM restaurants WHERE city=$1 AND ($2::text IS NULL OR cuisine ILIKE '%' || $2 || '%')`,
    [user.city, req.cuisine?.replace(/[%_\\]/g, '') || null],
  );
  const open = rows.filter((r) => acceptsOrders(r) && (req.cuisine || r.cuisine !== 'Desserts'));
  const dishes = await q.query<Dish>('SELECT * FROM dishes WHERE restaurant_id = ANY($1) ORDER BY id', [
    open.map((r) => r.id),
  ]);

  const kitchens = open.map((r) => {
    const travel = travelMinutes(user, r);
    const usable = dishes
      .filter(
        (d) =>
          d.restaurant_id === r.id &&
          !safetyIssues(user.diet, shared, d).length &&
          d.prep_minutes + travel <= (req.max_eta_minutes ?? Infinity),
      )
      .sort((a, b) => appeal(b) - appeal(a) || a.price - b.price);
    return { r, travel, choices: guests.map((g) => usable.filter((d) => fits(d, g))) };
  });
  const feasible = kitchens.filter((k) => k.choices.every((c) => c.length));
  const plans = feasible
    .flatMap(({ r, travel, choices }) => {
      const picks = assign(choices, req.max_total ?? Infinity);
      if (!picks) return [];
      return {
        restaurant_id: r.id,
        restaurant: r.name,
        cuisine: r.cuisine,
        rating: r.rating,
        total: sum(picks),
        eta_minutes: Math.max(...picks.map((d) => d.prep_minutes)) + travel,
        lowest_dish_rating: Math.min(...picks.map((d) => d.rating)),
        meals: guests.map((g, i) => ({
          name: g.name,
          diet: g.diet,
          avoid_allergens: i === 0 ? shared : g.avoid,
          ...{ dish: dishView(picks[i], travel), choices: choices[i].length },
        })),
      };
    })
    .sort((a, b) => b.lowest_dish_rating - a.lowest_dish_rating || a.eta_minutes - b.eta_minutes || a.total - b.total);

  const cheapest = feasible.map((k) => k.choices.reduce((s, c) => s + Math.min(...c.map((d) => d.price)), 0));
  return {
    city: user.city,
    checked: open.length,
    works_for_everyone: feasible.length,
    plans: plans.slice(0, MAX_PLANS),
    cheapest_total: cheapest.length ? Math.min(...cheapest) : null,
    hardest_to_match: feasible.length
      ? []
      : guests
          .slice(1)
          .map((g, i) => ({
            name: g.name,
            restaurants_without_them: kitchens.filter((k) => k.choices.every((c, j) => j === i + 1 || c.length)).length,
          }))
          .filter((g) => g.restaurants_without_them > 0)
          .sort((a, b) => b.restaurants_without_them - a.restaurants_without_them),
  };
}

/** Re-checks every dish against its own eater, then adds all of them or none. */
export function addGroupMeal(
  db: Db,
  user: User,
  meals: Meal[],
  opts: { avoid_allergens?: string[]; replace_cart?: boolean } = {},
) {
  return db.tx(async (q) => {
    await lockCart(q, user.id);
    if (opts.replace_cart) await emptyCart(q, user.id);
    for (const m of meals) {
      const dish = await addDish(q, user, m.dish_id, 1, { avoid_allergens: opts.avoid_allergens, added_by: m.name });
      const issues = safetyIssues(m.diet ?? 'nonveg', canonicalAllergens(m.avoid_allergens ?? []), dish);
      if (issues.length) {
        throw new AppError(
          'UNSAFE_DISH',
          `Nothing was added: ${dish.name} conflicts with ${m.name}'s ${issues.map((i) => i.replace(':', ' ')).join(', ')}.`,
          409,
          { dish_id: dish.id, person: m.name, issues },
        );
      }
    }
    return viewCart(q, user);
  });
}
