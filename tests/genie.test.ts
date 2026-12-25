import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { config } from '../src/config.ts';
import { boot } from './helpers.ts';

let app: Awaited<ReturnType<typeof boot>>;
before(async () => {
  app = await boot();
});
after(() => app.close());

const cart = async (tok: string) => (await app.http('GET', '/api/cart', tok)).body;

test('multi-turn: order, make it two, swap for less spicy, conditional yes, yes', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Delhi' });
  const first = await app.say(tok, 'kadai paneer please');
  assert.match(first.text, /Kadai Paneer[\s\S]*Total ₹[\s\S]*yes/);
  assert.equal(first.order, undefined);

  await app.say(tok, 'make it two');
  const before = await cart(tok);
  assert.equal(before.items[0].quantity, 2);

  await app.say(tok, 'swap the paneer for something less spicy');
  const swapped = await cart(tok);
  assert.equal(swapped.items.length, 1);
  assert.equal(swapped.items[0].quantity, 2);
  assert.ok(swapped.items[0].spice_level < before.items[0].spice_level);

  assert.equal((await app.say(tok, 'yes but make it one')).order, undefined);
  assert.equal((await cart(tok)).items[0].quantity, 1);
  assert.equal((await app.say(tok, 'yes')).order.status, 'PLACED');
  assert.equal((await app.say(tok, 'yes')).order, undefined, 'a second yes does not order again');
});

test('asks one question when vague, then acts', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Delhi' });
  const q = await app.say(tok, 'something nice');
  assert.equal(q.text.match(/\?/g)?.length, 1);
  assert.equal((await cart(tok)).items.length, 0);
  await app.say(tok, 'a dessert');
  assert.equal((await cart(tok)).items.length, 1);
});

test('asks which dish when an edit is ambiguous', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Delhi' });
  await app.say(tok, 'dal makhani');
  await app.say(tok, 'also add jeera rice');
  assert.equal((await cart(tok)).items.length, 2);
  const r = await app.say(tok, 'make it two');
  assert.match(r.text, /Which one do you mean/);
  assert.deepEqual(
    (await cart(tok)).items.map((i: any) => i.quantity),
    [1, 1],
  );
});

test('a stated limit covers the whole order until the user lifts it', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Mumbai' });
  await app.say(tok, 'something spicy under 300');
  assert.match((await app.say(tok, 'make it two')).text, /above your ₹300 limit/);
  assert.equal((await app.say(tok, 'yes')).order, undefined);
  assert.match((await app.say(tok, 'no limit')).text, /Total ₹/);
  assert.equal((await app.say(tok, 'yes')).order.status, 'PLACED');
});

test('yes approves only the preview in the last message, not an older one', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Mumbai' });
  await app.say(tok, 'something spicy under 300');
  assert.match((await app.say(tok, 'order 10 paneer biryanis')).text, /couldn't find/);
  assert.equal((await app.say(tok, 'yes')).order, undefined);
});

test('large orders are confirmed twice', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Mumbai', budget: 400 });
  await app.say(tok, 'order 10 paneer biryanis for the office');
  const once = await app.say(tok, 'yes');
  assert.equal(once.order, undefined);
  assert.match(once.text, /above ₹2000/);
  assert.equal((await app.say(tok, 'yes')).order.status, 'PLACED');
});

test('everyday words are not mistaken for dishes', async () => {
  const tok = await app.token({ diet: 'nonveg', allergens: ['shellfish'], city: 'Mumbai' });
  assert.match((await app.say(tok, 'i am starving')).text, /mood/);
  const r = await app.say(tok, 'can I get two mutton biryanis and a coke');
  assert.match(r.text, /2 × Mutton Biryani[\s\S]*coke \(not on Twiggy\)/);
  await app.say(tok, 'actually just one');
  await app.say(tok, 'add one more');
  assert.equal((await cart(tok)).items[0].quantity, 2);
  await app.say(tok, 'remove everything');
  assert.equal((await cart(tok)).items.length, 0);
});

test('loosely worded order and "usual"', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Bengaluru' });
  await app.say(tok, "hey, get me something hot and spicy, max 300 rupees, I can't eat peanuts");
  const c = await cart(tok);
  assert.ok(c.total <= 300 && c.items[0].spice_level >= 3 && !c.items[0].allergens.includes('peanut'));
  const done = await app.say(tok, 'ok go ahead');
  assert.match(done.text, /Order placed/);
  await app.say(tok, 'my usual please');
  assert.equal((await cart(tok)).items[0].dish_id, c.items[0].dish_id);
});

test('says so when an ingredient cannot be verified', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Delhi' });
  assert.match((await app.say(tok, 'dal makhani without garlic')).text, /can't check for garlic/);
});

/** Runs a scripted OpenAI-compatible server that stands in for a misbehaving model. */
async function withModel(steps: object[], fn: () => Promise<void>) {
  const seen: any[] = [];
  const srv = createServer((req, res) => {
    let body = '';
    req
      .on('data', (c) => {
        body += c;
      })
      .on('end', () => {
        seen.push(JSON.parse(body));
        const delta = steps[Math.min(seen.length, steps.length) - 1];
        if ('fail' in delta) {
          res.writeHead(429).end('slow down');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const chunks = [delta].flat().map((d) => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`);
        res.end(
          `${chunks.join('')}data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } })}\n\ndata: [DONE]\n\n`,
        );
      });
  }).listen(0);
  await new Promise((r) => srv.once('listening', r));
  Object.assign(config.llm, {
    baseUrl: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    apiKey: 'k',
    model: 'mock',
  });
  try {
    await fn();
  } finally {
    Object.assign(config.llm, { baseUrl: '', apiKey: '', model: '' });
    srv.close();
  }
  return seen;
}
const tool = (name: string, args: object) => ({
  tool_calls: [{ index: 0, id: `c_${name}`, function: { name, arguments: JSON.stringify(args) } }],
});

test('LLM mode: a model that rushes to order is blocked until the user says yes', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Bengaluru' });
  const seen = await withModel(
    [
      tool('add_to_cart', { dish_id: 'D0002' }),
      tool('add_to_cart', { dish_id: 'D0001' }),
      tool('preview_order', {}),
      tool('place_order', { confirmation_id: 'anything' }),
      { content: 'Added a dosa.' },
    ],
    async () => {
      const r = await app.say(tok, 'a dosa please');
      assert.equal(r.order, undefined);
      assert.ok(r.events.some((e) => e.type === 'tool_result' && /UNSAFE_DISH/.test(e.summary)));
      assert.ok(r.events.some((e) => e.type === 'tool_result' && /NEEDS_USER_YES/.test(e.summary)));
      assert.match(r.text, /Added a dosa\.[\s\S]*Total ₹343/);
      assert.equal(r.events.at(-1).usage.input, 500);
      assert.equal((await app.say(tok, 'yes')).order.status, 'PLACED');
    },
  );
  assert.equal(seen.length, 5, 'the final yes did not need the model');
});

test('LLM mode: falls back to the rules planner when the provider fails', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Delhi' });
  await withModel([{ fail: true }], async () => {
    const r = await app.say(tok, 'kadai paneer');
    assert.match(r.events.at(-1).mode, /fallback/);
    assert.match(r.text, /Total ₹/);
  });
});

test('LLM mode: a busy model is replaced by the next one in LLM_MODEL', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Delhi' });
  const seen = await withModel([{ fail: true }, { content: 'What would you like?' }], async () => {
    config.llm.model = 'busy, backup';
    const r = await app.say(tok, 'hello');
    assert.equal(r.events.at(-1).mode, 'llm');
    assert.match(r.text, /What would you like/);
  });
  assert.deepEqual(
    seen.map((s) => s.model),
    ['busy', 'backup'],
  );
});

test('LLM mode: parallel tool calls sent without an index stay separate', async () => {
  const tok = await app.token({ diet: 'veg', city: 'Bengaluru' });
  const call = (id: string, query: string) => ({
    tool_calls: [{ id, function: { name: 'search_restaurants', arguments: JSON.stringify({ query }) } }],
  });
  const seen = await withModel([[call('a', 'dosa'), call('b', 'idli')], { content: 'Which one?' }], async () => {
    const r = await app.say(tok, 'dosa or idli');
    assert.deepEqual(r.tools, ['search_restaurants', 'search_restaurants']);
  });
  const sent = seen[1].messages.find((m: any) => m.tool_calls).tool_calls;
  assert.deepEqual(
    sent.map((c: any) => JSON.parse(c.function.arguments).query),
    ['dosa', 'idli'],
  );
});
