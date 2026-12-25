import { randomBytes } from 'node:crypto';
import { config } from '../config.ts';
import type { Db, Queryable } from '../db.ts';
import { AppError } from '../core/errors.ts';
import { ORDER_STATUSES, type OrderStatus, type User } from '../core/types.ts';
import { assertOrderable, cartHash, emptyCart, lockCart, viewCart, type CartView } from './cart.ts';
import { getRestaurant } from './catalog.ts';

const newId = (prefix: string) => `${prefix}_${randomBytes(18).toString('base64url')}`;

function reasonsToAskAgain(user: User, total: number): string[] {
  const reasons: string[] = [];
  if (total > config.highValueLimit) reasons.push(`above_${config.highValueLimit}`);
  if (user.budget !== null && total > user.budget) reasons.push('over_budget');
  return reasons;
}

async function createConfirmation(q: Queryable, user: User, cart: CartView, stage: 1 | 2, reasons: string[]) {
  const id = newId('cnf');
  const [{ expires_at }] = await q.query<{ expires_at: Date }>(
    `INSERT INTO confirmations (id, user_id, cart_hash, total, stage, reasons, expires_at)
     VALUES ($1,$2,$3,$4,$5,$6, now() + make_interval(secs => $7)) RETURNING expires_at`,
    [id, user.id, cartHash(user, cart), cart.total, stage, reasons, config.confirmTtlSeconds],
  );
  return { confirmation_id: id, expires_at: new Date(expires_at).toISOString() };
}

export function previewOrder(db: Db, user: User, opts: { max_total?: number } = {}) {
  return db.tx(async (q) => {
    await lockCart(q, user.id);
    const cart = await viewCart(q, user);
    assertOrderable(user, cart, cart.restaurant && (await getRestaurant(q, cart.restaurant.restaurant_id)));
    if (opts.max_total !== undefined && cart.total > opts.max_total) {
      throw new AppError(
        'OVER_MAX_TOTAL',
        `The cart is ₹${cart.total}, above the user's limit of ₹${opts.max_total}. Change the cart.`,
        409,
        { total: cart.total, max_total: opts.max_total },
      );
    }
    const reasons = reasonsToAskAgain(user, cart.total);
    return {
      ...(await createConfirmation(q, user, cart, 1, reasons)),
      needs_second_confirmation: reasons.length > 0,
      reasons,
      cart,
    };
  });
}

export type PlaceResult =
  | { placed: true; order: OrderView }
  | { placed: false; confirmation_id: string; expires_at: string; total: number; reasons: string[] };

/** Creates an order only for a valid, unused confirmation that still matches the cart. */
export function placeOrder(db: Db, user: User, confirmationId: string): Promise<PlaceResult> {
  return db.tx(async (q) => {
    await lockCart(q, user.id);
    const [c] = await q.query(
      'SELECT *, expires_at <= now() AS expired FROM confirmations WHERE id=$1 AND user_id=$2 FOR UPDATE',
      [confirmationId, user.id],
    );
    if (!c)
      throw new AppError(
        'INVALID_CONFIRMATION',
        'Unknown confirmation id. Call preview_order and show it to the user first.',
        409,
      );
    if (c.used_at)
      throw new AppError('CONFIRMATION_USED', 'This confirmation id was already used. Preview the cart again.', 409);
    if (c.expired)
      throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation expired. Preview the cart again.', 409);

    const cart = await viewCart(q, user);
    if (c.cart_hash !== cartHash(user, cart)) {
      throw new AppError('CART_CHANGED', 'The cart or profile changed after the preview. Preview it again.', 409);
    }
    const r = cart.restaurant && (await getRestaurant(q, cart.restaurant.restaurant_id));
    assertOrderable(user, cart, r);
    await q.query('UPDATE confirmations SET used_at=now() WHERE id=$1', [c.id]);

    const reasons = reasonsToAskAgain(user, cart.total);
    if (c.stage === 1 && reasons.length) {
      return { placed: false, ...(await createConfirmation(q, user, cart, 2, reasons)), total: cart.total, reasons };
    }
    const id = newId('ord');
    await q.query(
      `INSERT INTO orders (id, user_id, restaurant_id, confirmation_id, status, total, address, prep_minutes, travel_minutes)
      VALUES ($1,$2,$3,$4,'PLACED',$5,$6,$7,$8)`,
      [id, user.id, r!.id, c.id, cart.total, user.address, cart.prep_minutes, cart.travel_minutes],
    );
    for (const i of cart.items) {
      await q.query('INSERT INTO order_items VALUES ($1,$2,$3,$4,$5)', [
        id,
        i.dish_id,
        i.name,
        i.unit_price,
        i.quantity,
      ]);
    }
    await q.query(`INSERT INTO order_events SELECT id, 'PLACED', placed_at FROM orders WHERE id=$1`, [id]);
    await emptyCart(q, user.id);
    return { placed: true, order: await readOrder(q, user, id) };
  });
}

type OrderRow = {
  id: string;
  restaurant_id: string;
  status: OrderStatus;
  total: number;
  address: string;
  prep_minutes: number;
  travel_minutes: number;
  placed_at: Date;
};

export function schedule(o: Pick<OrderRow, 'prep_minutes' | 'travel_minutes'>): [OrderStatus, number][] {
  return [
    ['ACCEPTED', 2],
    ['PREPARING', 5],
    ['OUT_FOR_DELIVERY', Math.max(o.prep_minutes, 6)],
    ['DELIVERED', Math.max(o.prep_minutes, 6) + o.travel_minutes],
  ];
}
/** Derives order status from elapsed time, so the simulator needs no background worker. */
async function advance(q: Queryable, o: OrderRow): Promise<OrderRow> {
  if (o.status === 'DELIVERED' || o.status === 'CANCELLED') return o;
  const steps = schedule(o);
  for (let i = steps.findIndex(([s]) => s === o.status) + 1; i < steps.length; i++) {
    const at = new Date(new Date(o.placed_at).getTime() + (steps[i][1] * 60000) / config.simSpeed);
    if (at.getTime() > Date.now()) break;
    const [moved] = await q.query('UPDATE orders SET status=$2 WHERE id=$1 AND status=$3 RETURNING id', [
      o.id,
      steps[i][0],
      o.status,
    ]);
    if (!moved) return (await q.query<OrderRow>('SELECT * FROM orders WHERE id=$1', [o.id]))[0];
    await q.query('INSERT INTO order_events VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [o.id, steps[i][0], at]);
    o = { ...o, status: steps[i][0] };
  }
  return o;
}

async function readOrder(q: Queryable, user: User, orderId?: string) {
  const [found] = await q.query<OrderRow>(
    `SELECT * FROM orders WHERE user_id=$1 AND ($2::text IS NULL OR id=$2) ORDER BY placed_at DESC LIMIT 1`,
    [user.id, orderId ?? null],
  );
  if (!found)
    throw new AppError(
      'ORDER_NOT_FOUND',
      orderId ? 'No such order for this user.' : 'This user has no orders yet.',
      404,
    );
  const o = await advance(q, found);
  const items = await q.query<{ dish_id: string; name: string; price: number; quantity: number }>(
    'SELECT dish_id, name, price, quantity FROM order_items WHERE order_id=$1 ORDER BY dish_id',
    [o.id],
  );
  const events = await q.query<{ status: OrderStatus; at: Date }>(
    'SELECT status, at FROM order_events WHERE order_id=$1 ORDER BY array_position($2::text[], status)',
    [o.id, [...ORDER_STATUSES]],
  );
  const elapsed = ((Date.now() - new Date(o.placed_at).getTime()) / 60000) * config.simSpeed;
  const done = o.status === 'DELIVERED' || o.status === 'CANCELLED';
  return {
    order_id: o.id,
    status: o.status,
    restaurant: (await getRestaurant(q, o.restaurant_id)).name,
    restaurant_id: o.restaurant_id,
    items,
    total: o.total,
    delivery_address: o.address,
    eta_minutes: done ? 0 : Math.max(1, Math.ceil(schedule(o)[3][1] - elapsed)),
    travel_minutes: o.travel_minutes,
    can_cancel: o.status === 'PLACED' || o.status === 'ACCEPTED',
    placed_at: new Date(o.placed_at).toISOString(),
    history: events.map((e) => ({ status: e.status, at: new Date(e.at).toISOString() })),
  };
}
export type OrderView = Awaited<ReturnType<typeof readOrder>>;
export const trackOrder = (q: Queryable, user: User, orderId?: string) => readOrder(q, user, orderId);

export function cancelOrder(db: Db, user: User, orderId: string) {
  return db.tx(async (q) => {
    await readOrder(q, user, orderId);
    const [ok] = await q.query(
      `UPDATE orders SET status='CANCELLED' WHERE id=$1 AND user_id=$2 AND status IN ('PLACED','ACCEPTED') RETURNING id`,
      [orderId, user.id],
    );
    const now = await readOrder(q, user, orderId);
    if (!ok)
      throw new AppError('CANNOT_CANCEL', `Too late to cancel: the order is ${now.status}.`, 409, {
        status: now.status,
      });
    await q.query(`INSERT INTO order_events VALUES ($1,'CANCELLED',now())`, [orderId]);
    return readOrder(q, user, orderId);
  });
}

/** Returns recent orders and the most repeated dish, optionally for one restaurant. */
export async function pastOrders(q: Queryable, user: User, restaurantName?: string) {
  const like = restaurantName ? `%${restaurantName.replace(/[%_\\]/g, '')}%` : null;
  const orders = await q.query(
    `SELECT o.id AS order_id, r.name AS restaurant, o.status, o.total, o.placed_at,
       (SELECT string_agg(i.quantity || ' x ' || i.name, ', ') FROM order_items i WHERE i.order_id=o.id) AS items
     FROM orders o JOIN restaurants r ON r.id=o.restaurant_id
     WHERE o.user_id=$1 AND ($2::text IS NULL OR r.name ILIKE $2) ORDER BY o.placed_at DESC LIMIT 5`,
    [user.id, like],
  );
  const [usual] = await q.query(
    `SELECT i.dish_id, i.name, r.name AS restaurant, r.id AS restaurant_id, count(*)::int AS times_ordered
     FROM order_items i JOIN orders o ON o.id=i.order_id JOIN restaurants r ON r.id=o.restaurant_id
     WHERE o.user_id=$1 AND o.status <> 'CANCELLED' AND ($2::text IS NULL OR r.name ILIKE $2)
     GROUP BY 1,2,3,4 ORDER BY 5 DESC, max(o.placed_at) DESC LIMIT 1`,
    [user.id, like],
  );
  return {
    orders: orders.map((o) => ({ ...o, placed_at: new Date(o.placed_at).toISOString() })) as any[],
    usual: (usual ?? null) as any,
  };
}
