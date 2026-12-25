import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { safetyIssues } from '../src/core/safety.ts';
import type { Diet } from '../src/core/types.ts';
import { boot, dishes, restaurants } from './helpers.ts';

let app: Awaited<ReturnType<typeof boot>>;
before(async () => {
  app = await boot();
});
after(() => app.close());

const dish = (id: string) => dishes.find((d) => d.id === id)!;
const PEOPLE = [
  { name: 'Riya', diet: 'jain', avoid_allergens: ['dairy'] },
  { name: 'Kabir', diet: 'nonveg', avoid_allergens: ['peanut'], min_spice: 3 },
  { name: 'Meera', diet: 'eggetarian', avoid_allergens: ['gluten'], max_spice: 2 },
];

test('finds a table exactly where the raw data allows one, and every dish suits its eater', async () => {
  for (const city of new Set(restaurants.map((r) => r.city))) {
    const c = await app.mcp(await app.token({ diet: 'nonveg', allergens: ['shellfish'], city }));
    const { data } = await c.call('plan_group_meal', { people: PEOPLE });
    const possible = restaurants.filter((r) => {
      if (r.city !== city || !r.is_open || r.cuisine === 'Desserts') return false;
      const menu = dishes.filter((d) => d.restaurant_id === r.id && !d.allergens.includes('shellfish'));
      const has = (ok: (d: (typeof menu)[number]) => boolean) => menu.some(ok);
      return (
        menu.length > 0 &&
        has((d) => d.jain_friendly && d.veg_type === 'veg' && !/dairy|egg/.test(d.allergens.join())) &&
        has((d) => !d.allergens.includes('peanut') && d.spice_level >= 3) &&
        has((d) => d.veg_type !== 'nonveg' && !d.allergens.includes('gluten') && d.spice_level <= 2)
      );
    });
    assert.equal(data.works_for_everyone, possible.length, city);
    for (const plan of data.plans) {
      assert.equal(plan.meals.length, 4);
      assert.equal(
        plan.total,
        plan.meals.reduce((s: number, m: any) => s + dish(m.dish.dish_id).price, 0),
      );
      for (const m of plan.meals) {
        const d = dish(m.dish.dish_id);
        assert.equal(d.restaurant_id, plan.restaurant_id);
        assert.deepEqual(safetyIssues(m.diet as Diet, ['shellfish', ...m.avoid_allergens], d), []);
      }
    }
  }
});

test('stays within the table budget, or says the cheapest total', async () => {
  const c = await app.mcp(await app.token({ diet: 'veg', city: 'Delhi' }));
  const people = [{ name: 'Riya', max_spice: 3 }, { name: 'Kabir' }];
  const { data } = await c.call('plan_group_meal', { people });
  const limit = data.cheapest_total;
  const tight = (await c.call('plan_group_meal', { people, max_total: limit })).data;
  assert.equal(tight.plans[0].total, limit);
  assert.equal((await c.call('plan_group_meal', { people, max_total: limit - 1 })).data.plans.length, 0);
});

test('one unsafe dish for one person adds nothing at all', async () => {
  const c = await app.mcp(await app.token({ diet: 'nonveg', city: 'Bengaluru' }));
  const open = new Set(restaurants.filter((r) => r.city === 'Bengaluru' && r.is_open).map((r) => r.id));
  const dairy = dishes.find((d) => open.has(d.restaurant_id) && d.allergens.includes('dairy'))!;
  const fine = dishes.find((d) => d.restaurant_id === dairy.restaurant_id && d.id !== dairy.id)!;
  const r = await c.call('add_group_meal', {
    meals: [
      { name: 'Me', dish_id: fine.id },
      { name: 'Riya', dish_id: dairy.id, avoid_allergens: ['dairy'] },
    ],
  });
  assert.equal(r.code, 'UNSAFE_DISH');
  assert.equal(r.error.person, 'Riya');
  assert.equal((await c.call('view_cart')).data.items.length, 0);
});

test("the account holder's own allergy covers the whole table", async () => {
  const c = await app.mcp(await app.token({ diet: 'veg', allergens: ['dairy'], city: 'Mumbai' }));
  const { data } = await c.call('plan_group_meal', { people: [{ name: 'Kabir', diet: 'nonveg' }] });
  assert.ok(data.plans.length);
  for (const m of data.plans.flatMap((p: any) => p.meals))
    assert.deepEqual(safetyIssues('veg', ['dairy'], dish(m.dish.dish_id)), []);
});

test('chat: describe the table, choose a plan, see names in the preview, then order', async () => {
  const tok = await app.token({ diet: 'nonveg', city: 'Delhi' });
  const plan = await app.say(tok, 'Feed the table. Riya: jain. Kabir: non-veg, no peanuts, spicy.');
  assert.deepEqual(plan.tools, ['plan_group_meal']);
  assert.ok(plan.events.find((e) => e.type === 'tables').plans.length);
  const picked = await app.say(tok, '1');
  assert.match(picked.text, /for Riya[\s\S]*Reply "yes"/);
  assert.equal(picked.order, undefined);
  const again = await app.say(tok, 'ok. Riya: jain. Kabir: non-veg, no peanuts, spicy.');
  assert.equal(again.order, undefined, 'a new table request never approves the earlier preview');
  await app.say(tok, '1');
  const cart = (await app.http('GET', '/api/cart', tok)).body;
  assert.deepEqual(cart.avoiding_allergens, [], "Kabir's allergy is not applied to everyone");
  let last = await app.say(tok, 'yes');
  if (!last.order) last = await app.say(tok, 'yes');
  assert.equal(last.order.status, 'PLACED');
});
