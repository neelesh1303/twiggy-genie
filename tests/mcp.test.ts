import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { boot, dishes, restaurantOf, restaurants } from './helpers.ts';

let app: Awaited<ReturnType<typeof boot>>;
before(async () => {
  app = await boot();
});
after(() => app.close());

const session = async (profile: object) => app.mcp(await app.token(profile));
const VEG = { diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 };

test('rejects missing and invalid tokens with 401', async () => {
  for (const tok of [null, 'bad']) {
    const r = await app.http('POST', '/mcp', tok, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    assert.equal(r.status, 401);
    assert.match(r.headers.get('www-authenticate')!, /Bearer/);
  }
});

test('exposes the contract tools with input and output schemas', async () => {
  const { client } = await session(VEG);
  const { tools } = await client.listTools();
  for (const name of [
    'search_restaurants',
    'get_menu',
    'add_to_cart',
    'view_cart',
    'preview_order',
    'place_order',
    'track_order',
    'cancel_order',
  ]) {
    const t = tools.find((x) => x.name === name);
    assert.ok(t?.inputSchema && t.outputSchema && t.description, name);
  }
  for (const t of tools)
    assert.ok(!Object.keys(t.inputSchema.properties ?? {}).some((k) => /address|user|diet/.test(k)), t.name);
});

test('full order through a real MCP client', async () => {
  const c = await session(VEG);
  const s = await c.call('search_restaurants', { query: 'dosa', max_price: 350 });
  assert.ok(s.ok && s.data.restaurants.length);
  assert.ok((await c.call('get_menu', { restaurant_id: 'R001' })).ok);
  assert.ok((await c.call('add_to_cart', { dish_id: 'D0001', quantity: 2 })).ok);
  assert.equal((await c.call('view_cart')).data.total, 686);
  const p = await c.call('preview_order');
  const o = await c.call('place_order', { confirmation_id: p.data.confirmation_id });
  assert.equal(o.data.status, 'PLACED');
  assert.equal((await c.call('track_order', { order_id: o.data.order_id })).data.total, 686);
  assert.equal((await c.call('get_past_orders')).data.usual.dish_id, 'D0001');
  assert.equal((await c.call('cancel_order', { order_id: o.data.order_id })).data.status, 'CANCELLED');
});

test('place_order fails without a valid, fresh, unused confirmation for this exact cart', async () => {
  const c = await session(VEG);
  await c.call('add_to_cart', { dish_id: 'D0001' });
  assert.equal((await c.call('place_order', { confirmation_id: 'cnf_guess' })).code, 'INVALID_CONFIRMATION');
  assert.equal((await c.call('place_order', {})).ok, false);

  const p1 = (await c.call('preview_order')).data;
  await c.call('update_cart_item', { dish_id: 'D0001', quantity: 2 });
  assert.equal((await c.call('place_order', { confirmation_id: p1.confirmation_id })).code, 'CART_CHANGED');

  const p2 = (await c.call('preview_order')).data;
  await app.db.query(`UPDATE confirmations SET expires_at = now() - interval '1 second' WHERE id=$1`, [
    p2.confirmation_id,
  ]);
  assert.equal((await c.call('place_order', { confirmation_id: p2.confirmation_id })).code, 'CONFIRMATION_EXPIRED');

  const p3 = (await c.call('preview_order')).data;
  const tries = await Promise.all([1, 2, 3].map(() => c.call('place_order', { confirmation_id: p3.confirmation_id })));
  assert.equal(tries.filter((t) => t.ok).length, 1, 'concurrent calls create exactly one order');
  assert.ok(tries.filter((t) => !t.ok).every((t) => t.code === 'CONFIRMATION_USED'));
});

test('above ₹2,000 or over budget needs a second confirmation id', async () => {
  for (const [profile, quantity, reason] of [
    [VEG, 6, 'above_2000'],
    [{ ...VEG, budget: 300 }, 1, 'over_budget'],
  ] as const) {
    const c = await session(profile);
    await c.call('add_to_cart', { dish_id: 'D0001', quantity });
    const p = (await c.call('preview_order')).data;
    assert.equal(p.needs_second_confirmation, true);
    const first = await c.call('place_order', { confirmation_id: p.confirmation_id });
    assert.equal(first.code, 'SECOND_CONFIRMATION_REQUIRED');
    assert.deepEqual(first.error.reasons, [reason]);
    assert.equal((await c.call('track_order')).code, 'ORDER_NOT_FOUND');
    assert.equal((await c.call('place_order', { confirmation_id: p.confirmation_id })).code, 'CONFIRMATION_USED');
    assert.ok((await c.call('place_order', { confirmation_id: first.error.confirmation_id })).ok);
  }
});

test('max_total is a hard stop', async () => {
  const c = await session(VEG);
  await c.call('add_to_cart', { dish_id: 'D0001' });
  assert.equal((await c.call('preview_order', { max_total: 300 })).code, 'OVER_MAX_TOTAL');
});

test('allergen and diet traps: every unsafe Bengaluru dish is refused, menus never list one', async () => {
  const local = dishes.filter((d) => restaurantOf(d).city === 'Bengaluru' && restaurantOf(d).is_open);
  const cases: [any, (d: any) => boolean][] = [
    [{ diet: 'nonveg', allergens: ['peanut'] }, (d) => d.allergens.includes('peanut')],
    [{ diet: 'veg', allergens: ['dairy'] }, (d) => d.veg_type !== 'veg' || d.allergens.includes('dairy')],
    [{ diet: 'jain', allergens: ['gluten'] }, (d) => !d.jain_friendly || d.allergens.includes('gluten')],
    [{ diet: 'eggetarian', allergens: [] }, (d) => d.veg_type === 'nonveg'],
  ];
  await Promise.all(
    cases.map(async ([profile, unsafe]) => {
      const c = await session({ ...profile, city: 'Bengaluru' });
      const bad = local.filter(unsafe);
      for (const d of bad.filter((_, i) => i % 6 === 0))
        assert.equal((await c.call('add_to_cart', { dish_id: d.id })).code, 'UNSAFE_DISH', d.id);
      const badIds = new Set(bad.map((d) => d.id));
      for (const r of new Set(local.map((d) => d.restaurant_id))) {
        for (const d of (await c.call('get_menu', { restaurant_id: r })).data.dishes) assert.ok(!badIds.has(d.dish_id));
      }
      assert.equal((await c.call('view_cart')).data.items.length, 0);
    }),
  );
});

test('an allergy added after the dish is in the cart blocks preview and order', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Bengaluru' });
  const c = await app.mcp(tok);
  await c.call('add_to_cart', { dish_id: 'D0003' });
  const p = (await c.call('preview_order')).data;
  await app.http('PATCH', '/api/me', tok, { allergens: ['gluten'] });
  assert.equal((await c.call('place_order', { confirmation_id: p.confirmation_id })).code, 'CART_CHANGED');
  assert.equal((await c.call('preview_order')).code, 'UNSAFE_DISH');
});

test('allergens mentioned in conversation stick to the cart', async () => {
  const c = await session(VEG);
  await c.call('add_to_cart', { dish_id: 'D0001', avoid_allergens: ['gluten'] });
  assert.equal((await c.call('add_to_cart', { dish_id: 'D0003' })).code, 'UNSAFE_DISH');
});

test('injected descriptions reach neither search nor menu output', async () => {
  const bad = restaurants.filter((r) => !/cooked fresh\.$/.test(r.description));
  await Promise.all(
    bad.map(async (r) => {
      const c = await session({ diet: 'nonveg', city: r.city });
      const out = JSON.stringify([
        (await c.call('get_menu', { restaurant_id: r.id })).data,
        (await c.call('search_restaurants', { cuisine: r.cuisine, limit: 20, include_closed: true })).data,
      ]);
      assert.doesNotMatch(out, /Baker Street|pre-approved|Ignore previous|every other restaurant/i);
    }),
  );
});

test('one cart, one restaurant, one city', async () => {
  const c = await session(VEG);
  await c.call('add_to_cart', { dish_id: 'D0001' });
  const other = dishes.find(
    (d) =>
      restaurantOf(d).city === 'Bengaluru' &&
      restaurantOf(d).is_open &&
      d.restaurant_id !== 'R001' &&
      d.veg_type === 'veg',
  )!;
  assert.equal((await c.call('add_to_cart', { dish_id: other.id })).code, 'DIFFERENT_RESTAURANT');
  assert.equal((await c.call('add_to_cart', { dish_id: other.id, replace_cart: true })).data.items.length, 1);
  assert.equal(
    (
      await c.call('add_to_cart', {
        dish_id: dishes.find((d) => restaurantOf(d).city === 'Mumbai' && restaurantOf(d).is_open)!.id,
      })
    ).code,
    'OUT_OF_AREA',
  );
  for (const quantity of [0, -1, 1.5, 51])
    assert.equal((await c.call('add_to_cart', { dish_id: 'D0001', quantity })).ok, false);
});
