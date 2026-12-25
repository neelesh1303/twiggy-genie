import { randomBytes } from 'node:crypto';
import type { Db, Queryable } from '../db.ts';
import { AppError } from '../core/errors.ts';
import type { User } from '../core/types.ts';
import { addToCart, viewCart } from './cart.ts';
import { getMenu } from './catalog.ts';

export async function createGroupLink(q: Queryable, user: User): Promise<string> {
  const cart = await viewCart(q, user);
  if (!cart.items.length) throw new AppError('CART_EMPTY', 'Add one dish first so friends know the restaurant.', 409);
  const code = randomBytes(12).toString('base64url');
  await q.query(`INSERT INTO group_links VALUES ($1,$2, now() + interval '2 hours')`, [code, user.id]);
  return code;
}

async function hostFor(q: Queryable, code: string): Promise<User> {
  const [u] = await q.query<User>(
    `SELECT u.id, u.email, u.name, u.city, u.address, u.lat, u.lng, u.diet, u.allergens, u.budget
     FROM group_links g JOIN users u ON u.id=g.user_id WHERE g.code=$1 AND g.expires_at > now()`,
    [code],
  );
  if (!u) throw new AppError('LINK_EXPIRED', 'This group link is invalid or has expired.', 404);
  return u;
}

export async function viewGroup(q: Queryable, code: string) {
  const host = await hostFor(q, code);
  const cart = await viewCart(q, host);
  if (!cart.restaurant) return { host: host.name, open: false, restaurant: null, items: [], total: 0, menu: [] };
  const menu = await getMenu(q, host, cart.restaurant.restaurant_id, { avoid_allergens: cart.avoiding_allergens });
  return {
    host: host.name,
    open: true,
    restaurant: cart.restaurant.name,
    total: cart.total,
    items: cart.items.map(({ name, quantity, added_by }) => ({ name, quantity, added_by })),
    menu: menu.dishes.map(({ dish_id, name, price, veg_type, spice_level, allergens }) => ({
      dish_id,
      name,
      price,
      veg_type,
      spice_level,
      allergens,
    })),
  };
}

export async function addToGroup(db: Db, code: string, friend: string, dishId: string, quantity: number) {
  const host = await hostFor(db, code);
  if (!(await viewCart(db, host)).items.length)
    throw new AppError('GROUP_CLOSED', 'The host has already ordered or cleared the cart.', 409);
  await addToCart(db, host, dishId, quantity, { added_by: friend });
  return viewGroup(db, code);
}
