import { createHash } from 'node:crypto';
import type { Db, Queryable } from '../db.ts';
import { AppError } from '../core/errors.ts';
import { travelMinutes } from '../core/geo.ts';
import { acceptsOrders } from '../core/hours.ts';
import { canonicalAllergens, safetyIssues } from '../core/safety.ts';
import type { Allergen, Dish, Restaurant, User } from '../core/types.ts';
import { getRestaurant } from './catalog.ts';

const MAX_QTY = 50;

/** Locks the cart row so concurrent edits and orders run one after another. */
export async function lockCart(q: Queryable, userId: string) {
  await q.query('INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
  const [c] = await q.query<{ restaurant_id: string | null; avoid: Allergen[] }>(
    'SELECT restaurant_id, avoid FROM carts WHERE user_id=$1 FOR UPDATE',
    [userId],
  );
  return c;
}

export async function viewCart(q: Queryable, user: User) {
  const [cart] = await q.query<{ restaurant_id: string | null; avoid: Allergen[] }>(
    'SELECT restaurant_id, avoid FROM carts WHERE user_id=$1',
    [user.id],
  );
  const rows = await q.query<Dish & { quantity: number; added_by: string[] }>(
    `SELECT d.*, c.quantity, c.added_by FROM (
       SELECT dish_id, sum(quantity)::int AS quantity, array_agg(added_by ORDER BY added_by) AS added_by
       FROM cart_items WHERE user_id=$1 GROUP BY dish_id) c
     JOIN dishes d ON d.id = c.dish_id ORDER BY d.id`,
    [user.id],
  );
  const r = cart?.restaurant_id && rows.length ? await getRestaurant(q, cart.restaurant_id) : null;
  const avoid = [...new Set([...user.allergens, ...(cart?.avoid ?? [])])].sort();
  const travel = r ? travelMinutes(user, r) : 0;
  const prep = Math.max(0, ...rows.map((d) => d.prep_minutes));
  return {
    restaurant: r && { restaurant_id: r.id, name: r.name, cuisine: r.cuisine, is_open: acceptsOrders(r) },
    items: rows.map((d) => ({
      dish_id: d.id,
      name: d.name,
      unit_price: d.price,
      quantity: d.quantity,
      line_total: d.price * d.quantity,
      veg_type: d.veg_type,
      spice_level: d.spice_level,
      allergens: d.allergens,
      added_by: d.added_by.filter(Boolean),
      issues: safetyIssues(user.diet, avoid, d),
    })),
    total: rows.reduce((s, d) => s + d.price * d.quantity, 0),
    eta_minutes: r ? prep + travel : null,
    prep_minutes: prep,
    travel_minutes: travel,
    delivery_address: `${user.address}`,
    city: user.city,
    budget: user.budget,
    diet: user.diet,
    avoiding_allergens: avoid,
  };
}
export type CartView = Awaited<ReturnType<typeof viewCart>>;

/** Fingerprints what the user approved: dishes, prices, address and safety profile. */
export function cartHash(user: User, cart: CartView): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        cart.restaurant?.restaurant_id,
        cart.items.map((i) => [i.dish_id, i.quantity, i.unit_price]),
        user.address,
        user.city,
        user.lat,
        user.lng,
        cart.diet,
        cart.avoiding_allergens,
      ]),
    )
    .digest('hex');
}

/** Checks everything an order needs; runs at preview and again at placement. */
export function assertOrderable(user: User, cart: CartView, r: Restaurant | null) {
  if (!cart.items.length || !r) throw new AppError('CART_EMPTY', 'The cart is empty. Add a dish first.', 409);
  if (!acceptsOrders(r)) throw new AppError('RESTAURANT_CLOSED', `${r.name} is closed and cannot take orders.`, 409);
  if (r.city !== user.city)
    throw new AppError('OUT_OF_AREA', `${r.name} is in ${r.city} and cannot deliver to ${user.city}.`, 409);
  const bad = cart.items.filter((i) => i.issues.length);
  if (bad.length) {
    throw new AppError(
      'UNSAFE_DISH',
      `Remove these first, they conflict with the user's diet or allergies: ${bad.map((i) => i.name).join(', ')}.`,
      409,
      { dishes: bad.map((i) => ({ dish_id: i.dish_id, issues: i.issues })) },
    );
  }
}

export interface AddOptions {
  avoid_allergens?: string[];
  replace_cart?: boolean;
  added_by?: string;
}

export function addToCart(db: Db, user: User, dishId: string, quantity: number, opts: AddOptions = {}) {
  return db.tx(async (q) => {
    await addDish(q, user, dishId, quantity, opts);
    return viewCart(q, user);
  });
}

/** Adds one dish inside a transaction after checking availability, area, restaurant and safety. */
export async function addDish(q: Queryable, user: User, dishId: string, quantity: number, opts: AddOptions = {}) {
  const cart = await lockCart(q, user.id);
  const [dish] = await q.query<Dish>('SELECT * FROM dishes WHERE id=$1', [dishId.trim().toUpperCase()]);
  if (!dish) throw new AppError('DISH_NOT_FOUND', `No dish with id ${dishId.slice(0, 20)}.`, 404);
  const r = await getRestaurant(q, dish.restaurant_id);
  if (!acceptsOrders(r)) throw new AppError('RESTAURANT_CLOSED', `${r.name} is closed and cannot take orders.`, 409);
  if (r.city !== user.city)
    throw new AppError('OUT_OF_AREA', `${r.name} is in ${r.city}; the user's address is in ${user.city}.`, 409);

  const [{ n }] = await q.query<{ n: number }>('SELECT count(*)::int AS n FROM cart_items WHERE user_id=$1', [user.id]);
  const otherRestaurant = n > 0 && cart.restaurant_id !== r.id;
  const fresh = n === 0 || (otherRestaurant && opts.replace_cart);
  if (otherRestaurant && !opts.replace_cart) {
    throw new AppError(
      'DIFFERENT_RESTAURANT',
      'The cart has items from another restaurant. Ask the user, then retry with replace_cart=true.',
      409,
    );
  }
  const avoid = [...new Set([...(n === 0 ? [] : cart.avoid), ...canonicalAllergens(opts.avoid_allergens ?? [])])];
  const issues = safetyIssues(user.diet, [...user.allergens, ...avoid], dish);
  if (issues.length) {
    throw new AppError(
      'UNSAFE_DISH',
      `${dish.name} was not added: it conflicts with the user's ${issues.map((i) => i.replace(':', ' ')).join(', ')}.`,
      409,
      { dish_id: dish.id, issues },
    );
  }
  if (fresh) await q.query('DELETE FROM cart_items WHERE user_id=$1', [user.id]);
  await q.query('UPDATE carts SET restaurant_id=$2, avoid=$3 WHERE user_id=$1', [user.id, r.id, avoid]);

  const [{ have }] = await q.query<{ have: number }>(
    'SELECT coalesce(sum(quantity),0)::int AS have FROM cart_items WHERE user_id=$1 AND dish_id=$2',
    [user.id, dish.id],
  );
  if (have + quantity > MAX_QTY) throw new AppError('QUANTITY_LIMIT', `At most ${MAX_QTY} of one dish per order.`);
  await q.query(
    `INSERT INTO cart_items (user_id, dish_id, added_by, quantity) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id, dish_id, added_by) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
    [user.id, dish.id, opts.added_by ?? '', quantity],
  );
  return dish;
}

export function setQuantity(db: Db, user: User, dishId: string, quantity: number) {
  return db.tx(async (q) => {
    await lockCart(q, user.id);
    const id = dishId.trim().toUpperCase();
    const removed = await q.query('DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2 RETURNING dish_id', [
      user.id,
      id,
    ]);
    if (!removed.length) throw new AppError('NOT_IN_CART', 'That dish is not in the cart.', 404);
    if (quantity > 0)
      await q.query('INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1,$2,$3)', [user.id, id, quantity]);
    return viewCart(q, user);
  });
}

export function clearCart(db: Db, user: User) {
  return db.tx(async (q) => {
    await lockCart(q, user.id);
    await emptyCart(q, user.id);
    return viewCart(q, user);
  });
}
export async function emptyCart(q: Queryable, userId: string) {
  await q.query('DELETE FROM cart_items WHERE user_id=$1', [userId]);
  await q.query(`UPDATE carts SET restaurant_id=NULL, avoid='{}' WHERE user_id=$1`, [userId]);
}
