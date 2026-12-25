import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { config } from '../src/config.ts';
import { CITIES, travelMinutes } from '../src/core/geo.ts';
import { boot, dishes, restaurantOf, restaurants } from './helpers.ts';

let app: Awaited<ReturnType<typeof boot>>;
before(async () => {
  app = await boot();
});
after(() => app.close());

const account = (email: string, extra = {}) => ({
  email,
  password: 'correct horse',
  name: 'Asha',
  city: 'Pune',
  address: '12 MG Road',
  diet: 'veg',
  allergens: ['peanuts'],
  ...extra,
});

test('signup, login, and no password or hash in responses', async () => {
  const s = await app.http('POST', '/api/auth/signup', null, account('a@x.in'));
  assert.equal(s.status, 200);
  assert.deepEqual(s.body.user.allergens, ['peanut']);
  assert.ok(!JSON.stringify(s.body).includes('password'));
  assert.match(s.headers.get('set-cookie')!, /HttpOnly.*SameSite=Lax/i);
  assert.equal((await app.http('POST', '/api/auth/signup', null, account('A@x.in'))).status, 409);
  assert.equal((await app.http('POST', '/api/auth/login', null, { email: 'a@x.in', password: 'nope' })).status, 401);
  assert.equal(
    (await app.http('POST', '/api/auth/login', null, { email: 'a@x.in', password: 'correct horse' })).status,
    200,
  );
  assert.equal(
    (await app.http('POST', '/api/auth/signup', null, account('b@x.in', { allergens: ['sesame'] }))).body.error.code,
    'UNKNOWN_ALLERGEN',
  );
  const [row] = await app.db.query('SELECT password_hash FROM users WHERE email=$1', ['a@x.in']);
  assert.ok(!row.password_hash.includes('correct horse'));
});

test('every route needs a token', async () => {
  for (const [m, p] of [
    ['GET', '/api/me'],
    ['GET', '/api/cart'],
    ['GET', '/api/restaurants'],
    ['POST', '/api/orders'],
    ['POST', '/api/chat'],
  ]) {
    assert.equal((await app.http(m, p, 'bogus', m === 'POST' ? {} : undefined)).status, 401, p);
  }
});

test('search matches an independent filter over the raw dataset', async () => {
  const tok = await app.token({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  const { body } = await app.http(
    'GET',
    '/api/restaurants?max_price=300&min_spice=3&max_eta_minutes=35&min_rating=3.5&limit=50',
    tok,
  );
  const expected = dishes.filter((d) => {
    const r = restaurantOf(d);
    return (
      r.city === 'Bengaluru' &&
      r.is_open &&
      r.rating >= 3.5 &&
      d.veg_type === 'veg' &&
      !d.allergens.includes('egg') &&
      !d.allergens.includes('peanut') &&
      d.price <= 300 &&
      d.spice_level >= 3 &&
      d.prep_minutes + travelMinutes(CITIES.Bengaluru, r) <= 35
    );
  });
  assert.ok(expected.length > 0);
  assert.equal(
    body.restaurants.reduce((n: number, r: any) => n + r.matching_dishes, 0),
    expected.length,
  );
  for (const r of body.restaurants)
    for (const d of r.dishes) {
      assert.equal(d.eta_minutes, dishes.find((x) => x.id === d.dish_id)!.prep_minutes + r.travel_minutes);
    }
});

test('a dish query does not match on the restaurant name', async () => {
  const tok = await app.token({ diet: 'nonveg', city: 'Bengaluru' });
  const { body } = await app.http('GET', '/api/restaurants?query=dosa&limit=50', tok);
  for (const r of body.restaurants) for (const d of r.dishes) assert.match(d.name, /dosa/i);
});

test('a chicken roll from "Biryani Express" is not chicken biryani', async () => {
  const tok = await app.token({ diet: 'nonveg', city: 'Delhi' });
  assert.equal((await app.http('GET', '/api/restaurants?query=chicken%20biryani', tok)).body.total_restaurants, 0);
  assert.ok((await app.http('GET', '/api/restaurants?query=Biryani%20Express%2093', tok)).body.total_restaurants > 0);
});

test('all closed restaurants are hidden and refuse orders', async () => {
  const closed = restaurants.filter((r) => !r.is_open);
  assert.equal(closed.length, 9);
  await Promise.all(
    closed.map(async (r) => {
      const tok = await app.token({ diet: 'nonveg', city: r.city });
      const { body } = await app.http('GET', '/api/restaurants?limit=50', tok);
      assert.ok(!body.restaurants.some((x: any) => x.restaurant_id === r.id));
      const add = await app.http('POST', '/api/cart/items', tok, {
        dish_id: dishes.find((d) => d.restaurant_id === r.id)!.id,
      });
      assert.equal(add.body.error.code, 'RESTAURANT_CLOSED');
    }),
  );
});

test('a restaurant that closes after the preview cannot be ordered from', async () => {
  const tok = await app.token({ diet: 'nonveg', city: 'Bengaluru' });
  await app.http('POST', '/api/cart/items', tok, { dish_id: 'D0002' });
  const { body } = await app.http('POST', '/api/orders/preview', tok, {});
  await app.db.query(`UPDATE restaurants SET is_open=false WHERE id='R001'`);
  try {
    assert.equal(
      (await app.http('POST', '/api/orders', tok, { confirmation_id: body.confirmation_id })).body.error.code,
      'RESTAURANT_CLOSED',
    );
  } finally {
    await app.db.query(`UPDATE restaurants SET is_open=true WHERE id='R001'`);
  }
});

test('lifecycle runs in order, on schedule, and cancel closes at PREPARING', async () => {
  const place = async () => {
    const tok = await app.token({ diet: 'veg', city: 'Bengaluru' });
    await app.http('POST', '/api/cart/items', tok, { dish_id: 'D0001' });
    const pv = await app.http('POST', '/api/orders/preview', tok, {});
    return {
      tok,
      order: (await app.http('POST', '/api/orders', tok, { confirmation_id: pv.body.confirmation_id })).body,
    };
  };
  const { tok, order } = await place();
  assert.equal(order.status, 'PLACED');
  const at = async (simMinutes: number) => {
    await app.db.query(`UPDATE orders SET placed_at = now() - make_interval(secs => $2) WHERE id=$1`, [
      order.order_id,
      (simMinutes * 60) / config.simSpeed,
    ]);
    return (await app.http('GET', `/api/orders/${order.order_id}`, tok)).body;
  };
  assert.equal((await at(3)).status, 'ACCEPTED');
  assert.equal((await at(6)).status, 'PREPARING');
  assert.equal((await app.http('POST', `/api/orders/${order.order_id}/cancel`, tok)).body.error.code, 'CANNOT_CANCEL');
  assert.equal((await at(11)).status, 'OUT_FOR_DELIVERY');
  const done = await at(200);
  assert.equal(done.status, 'DELIVERED');
  assert.deepEqual(
    done.history.map((h: any) => h.status),
    ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'],
  );

  const second = await place();
  assert.equal(
    (await app.http('POST', `/api/orders/${second.order.order_id}/cancel`, second.tok)).body.status,
    'CANCELLED',
  );
});

test("users cannot see or touch each other's orders, carts or confirmations", async () => {
  const [a, b] = await Promise.all([1, 2].map(() => app.token({ diet: 'veg', city: 'Bengaluru' })));
  await app.http('POST', '/api/cart/items', a, { dish_id: 'D0001' });
  assert.equal((await app.http('GET', '/api/cart', b)).body.items.length, 0);
  await app.http('POST', '/api/cart/items', b, { dish_id: 'D0001' });
  const pv = await app.http('POST', '/api/orders/preview', a, {});
  assert.equal(
    (await app.http('POST', '/api/orders', b, { confirmation_id: pv.body.confirmation_id })).body.error.code,
    'INVALID_CONFIRMATION',
  );
  const order = (await app.http('POST', '/api/orders', a, { confirmation_id: pv.body.confirmation_id })).body;
  assert.equal((await app.http('GET', `/api/orders/${order.order_id}`, b)).status, 404);
  assert.equal((await app.http('POST', `/api/orders/${order.order_id}/cancel`, b)).status, 404);
});

test("group link: friends add to the host cart under the host's safety rules", async () => {
  const host = await app.token({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  assert.equal((await app.http('POST', '/api/group', host)).body.error.code, 'CART_EMPTY');
  await app.http('POST', '/api/cart/items', host, { dish_id: 'D0001' });
  const pv = await app.http('POST', '/api/orders/preview', host, {});
  const { code } = (await app.http('POST', '/api/group', host)).body;
  const bad = await app.http('POST', `/api/group/${code}/items`, null, { name: 'Ravi', dish_id: 'D0002' });
  assert.equal(bad.body.error.code, 'UNSAFE_DISH');
  const good = await app.http('POST', `/api/group/${code}/items`, null, {
    name: 'Ravi',
    dish_id: 'D0001',
    quantity: 2,
  });
  assert.equal(good.body.items[0].quantity, 3);
  assert.equal(
    (await app.http('POST', '/api/orders', host, { confirmation_id: pv.body.confirmation_id })).body.error.code,
    'CART_CHANGED',
  );
  assert.equal((await app.http('GET', '/api/group/nope')).status, 404);
});
