import { config, llmEnabled } from '../config.ts';
import type { Db } from '../db.ts';
import { AppError } from '../core/errors.ts';
import type { User } from '../core/types.ts';
import type { CartView } from '../services/cart.ts';
import { dishVocabulary } from '../services/catalog.ts';
import { runLlm, type Usage } from './llm.ts';
import { isVague, parse } from './parse.ts';
import { runRules } from './rules.ts';
import { parseTable, pickedPlan, tableText } from './table.ts';
import { newState, ToolHost, type Emit, type State } from './tools.ts';

const busy = new Set<string>();

async function loadState(db: Db, userId: string): Promise<State> {
  const [row] = await db.query('SELECT state FROM conversations WHERE user_id=$1', [userId]);
  return { ...newState(), ...(row?.state ?? {}) };
}
const saveState = (db: Db, userId: string, s: State) =>
  db.query(`INSERT INTO conversations VALUES ($1,$2::jsonb) ON CONFLICT (user_id) DO UPDATE SET state=EXCLUDED.state`, [
    userId,
    JSON.stringify(s),
  ]);
export const resetChat = (db: Db, user: User) => db.query('DELETE FROM conversations WHERE user_id=$1', [user.id]);

export const chatHistory = async (db: Db, user: User) => (await loadState(db, user.id)).history;

const why = (reasons: string[], budget: number | null) =>
  reasons
    .map((r) => (r === 'over_budget' ? `over your ₹${budget} budget` : `above ₹${config.highValueLimit}`))
    .join(' and ');

function previewText(cart: CartView, reasons: string[]): string {
  const lines = cart.items
    .map(
      (i) =>
        `• ${i.quantity} × ${i.name}${i.added_by.length ? ` (for ${i.added_by.join(', ')})` : ''}, ₹${i.line_total}`,
    )
    .join('\n');
  const warn = reasons.length ? `\nNote: this is ${why(reasons, cart.budget)}, so I will ask you twice.` : '';
  const ask = 'Shall I place it? Reply "yes" to order.';
  return `Your cart from ${cart.restaurant!.name}:\n${lines}\nTotal ₹${cart.total}, about ${cart.eta_minutes} min, to ${cart.delivery_address}.${warn}\n${ask}`;
}

/** Handles one chat message: safety rules in code run first, then the model or the rules planner. */
export async function chat(db: Db, user: User, message: string, emit: Emit): Promise<void> {
  if (busy.has(user.id)) throw new AppError('BUSY', 'I am still working on your last message.', 409);
  busy.add(user.id);
  const started = Date.now();
  const usage: Usage = { input: 0, output: 0 };
  let host: ToolHost | null = null;
  try {
    const state = await loadState(db, user.id);
    const oldOptions = state.options;
    const oldTables = state.tables;
    const table = parseTable(message);
    const p = table?.lead ?? parse(message);

    state.avoid = [...new Set([...state.avoid, ...p.avoid])];
    state.unverifiable = table?.unverifiable ?? p.unverifiable;
    if (p.maxTotal) state.maxTotal = p.maxTotal;
    if (p.noLimit) state.maxTotal = null;

    let reply = '';
    const write = (raw: string) => {
      if (!raw) return;
      const text = raw.replaceAll("the user's", 'your');
      const delta = (reply && !reply.endsWith('\n') ? '\n' : '') + text;
      reply += delta;
      emit({ type: 'text', delta });
    };

    host = new ToolHost(state, emit, p.yes && !table);
    await host.connect(db, user);
    let mode = llmEnabled() ? 'llm' : 'rules';

    if (state.pending && p.yes && !table) {
      mode = 'gate';
      const r = await host.call('place_order');
      if (!r.ok && !host.secondAsk) {
        write(r.message!);
        if (r.code !== 'CART_EMPTY') await preview(host);
      }
    } else if (state.pending && p.no && !table && !p.noLimit && p.text.split(' ').length <= 3) {
      mode = 'gate';
      state.pending = null;
      write('Okay, not ordering. Your cart is unchanged. What should I change?');
    } else {
      state.pending = null;
      const chosen = oldTables[table ? -1 : pickedPlan(p, oldTables.length)];
      state.tables = [];
      if (state.unverifiable.length)
        write(
          `I can't check for ${state.unverifiable.join(' or ')}: Twiggy's menu data doesn't label it. Please confirm with the restaurant.`,
        );
      if (table) {
        mode = 'table';
        const r = await host.call('plan_group_meal', {
          people: table.people,
          ...(Object.keys(table.me).length && { my_preferences: table.me }),
          ...(p.cuisine && { cuisine: p.cuisine }),
          ...(p.maxEta && { max_eta_minutes: p.maxEta }),
        });
        write(r.ok ? tableText(r.data, table.people.length, state.maxTotal) : r.message!);
      } else if (chosen) {
        mode = 'table';
        const r = await host.call('add_group_meal', {
          meals: chosen.meals.map((m: any) => ({
            name: m.name,
            diet: m.diet,
            avoid_allergens: m.avoid_allergens,
            dish_id: m.dish.dish_id,
          })),
          replace_cart: true,
        });
        write(r.ok ? `Added a dish for each of you from ${chosen.restaurant}.` : r.message!);
      } else if (mode === 'llm') {
        try {
          const mustAsk = !state.asked && !state.options.length && isVague(p);
          reply += await runLlm(user, state, message, host, emit, usage, mustAsk);
          state.asked = mustAsk ? reply : null;
        } catch (e) {
          console.error('LLM failed:', (e as Error).message);
          if (host.mutated) write('I lost my train of thought there. Here is where your cart stands.');
          else {
            mode = 'rules (LLM fallback)';
            write(await runRules(p, state, host, user.budget, await dishVocabulary(db)));
          }
        }
      } else {
        write(await runRules(p, state, host, user.budget, await dishVocabulary(db)));
      }
      const showCart = (/\bcart\b/.test(p.text) || p.noLimit) && !host.mutated;
      if (!host.placedOrder && !host.secondAsk && (host.mutated || showCart || (state.pending && mode === 'llm')))
        await preview(host);
    }

    if (state.options !== oldOptions && state.options.length) emit({ type: 'options', options: state.options });
    if (state.tables !== oldTables && state.tables.length) emit({ type: 'tables', plans: state.tables });
    if (host.secondAsk) {
      emit({ type: 'second_ask', total: host.secondAsk.total });
      write(
        `Just to be sure: ₹${host.secondAsk.total} is ${why(host.secondAsk.reasons, user.budget)}. Reply "yes" once more to place it.`,
      );
    }
    if (host.placedOrder) {
      const o = host.placedOrder;
      write(`Order placed with ${o.restaurant}: ₹${o.total}, arriving in about ${o.eta_minutes} min.`);
      emit({ type: 'order', order: o });
      Object.assign(state, { maxTotal: null, options: [], tables: [], asked: null, quantity: null });
    }

    state.history = [
      ...state.history,
      { role: 'user' as const, content: message },
      { role: 'assistant' as const, content: reply },
    ].slice(-20);
    await saveState(db, user.id, state);
    emit({
      type: 'done',
      mode,
      tool_calls: host.calls,
      latency_ms: Date.now() - started,
      usage,
      cost_usd: (usage.input * config.llm.priceIn + usage.output * config.llm.priceOut) / 1e6,
    });

    async function preview(h: ToolHost) {
      const cart = await h.call('view_cart');
      emit({ type: 'cart', cart: cart.data });
      if (!cart.data.items.length) return;
      const r = await h.call('preview_order');
      if (r.ok) {
        emit({ type: 'preview', cart: r.data.cart, reasons: r.data.reasons });
        write(previewText(r.data.cart, r.data.reasons));
      } else if (r.code === 'OVER_MAX_TOTAL')
        write(
          `That comes to ₹${r.data.total}, above your ₹${r.data.max_total} limit. Say "no limit" to go ahead, or ask for something cheaper.`,
        );
      else write(r.message!);
    }
  } finally {
    busy.delete(user.id);
    await host?.close();
  }
}
