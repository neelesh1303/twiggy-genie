import { tokenize } from '../services/catalog.ts';
import type { Parsed } from './parse.ts';
import type { Option, State, ToolHost } from './tools.ts';

const KNOWN_ABSENT =
  'pizza|burger|pasta|sushi|momo|sandwich|taco|ramen|shawarma|coffee|tea|chai|coke|pepsi|juice|water|lassi|ice cream|cake|fries|lasagna|steak|naan|roti';
const REF = /\b(it|that|this|them|same)\b/;

const list = (opts: Option[]) =>
  opts.map((o, i) => `${i + 1}. ${o.name}, ₹${o.price} from ${o.restaurant} (${o.eta_minutes} min)`).join('\n');

function toOptions(search: any): Option[] {
  return search.restaurants.flatMap((r: any) =>
    r.dishes.map((d: any) => ({
      dish_id: d.dish_id,
      name: d.name,
      price: d.price,
      eta_minutes: d.eta_minutes,
      rating: d.rating,
      spice: d.spice_level,
      veg_type: d.veg_type,
      cuisine: r.cuisine,
      restaurant: r.name,
      restaurant_id: r.restaurant_id,
    })),
  );
}
/** Picks options that differ by dish rather than sizes of the same one. */
function varied(opts: Option[], n = 3): Option[] {
  const seen = new Set<string>();
  return opts
    .filter((o) => {
      const k = o.name.replace(/ \([^)]*\)/g, '');
      return !seen.has(k) && seen.add(k);
    })
    .slice(0, n);
}

/** Plans a turn without an LLM, using the same MCP tools and gates. */
export async function runRules(
  p: Parsed,
  state: State,
  host: ToolHost,
  budget: number | null,
  vocabulary: Set<string>,
): Promise<string> {
  const t = p.text;
  const dishWords = (text: string) => tokenize(text.replace(/\bfrom\s+.*$/, ' ')).filter((w) => vocabulary.has(w));
  const cart = (await host.call('view_cart')).data;
  const lines: any[] = cart.items;
  const [words = [], ...later] = t
    .split(/,|\band\b|\bplus\b/)
    .map(dishWords)
    .filter((w) => w.length);
  const absent = new RegExp(`\\b(${KNOWN_ABSENT})s?\\b`).exec(t)?.[1];

  if (/\b(track|where is|where's|status|how long)\b/.test(t)) {
    const r = await host.call('track_order');
    if (!r.ok) return 'You have no orders yet.';
    return `Order from ${r.data.restaurant}: ${label(r.data.status)}${r.data.eta_minutes ? `, about ${r.data.eta_minutes} min left` : ''}.`;
  }
  if (/\bcancel\b/.test(t) && (/\border\b/.test(t) || !lines.length)) {
    const latest = await host.call('track_order');
    if (!latest.ok) return 'There is no order to cancel.';
    const r = await host.call('cancel_order', { order_id: latest.data.order_id });
    return r.ok ? 'Your order is cancelled.' : r.message!;
  }
  if (/\b(clear|empty)\b.*\bcart\b|\bstart over\b|\b(remove|delete) (everything|all)\b/.test(t)) {
    await host.call('clear_cart');
    return 'Cart cleared.';
  }
  if (/\b(show|view|what'?s in)\b.*\bcart\b/.test(t)) return lines.length ? '' : 'Your cart is empty.';

  if (p.noLimit && lines.length && !dishWords(t).length && !p.cuisine && !p.spicy && !p.mild) return '';

  if (/\busual\b/.test(t)) {
    const where = /\bfrom\s+(.+?)(?:'s)?\s*\??$/.exec(t)?.[1];
    const r = await host.call('get_past_orders', where ? { restaurant: where } : {});
    if (!r.data.usual)
      return ask(state, `I don't see a past order${where ? ` from ${where}` : ''} yet. What would you like today?`);
    const added = await host.call('add_to_cart', {
      dish_id: r.data.usual.dish_id,
      quantity: p.quantity ?? 1,
      replace_cart: true,
    });
    return added.ok ? `Your usual: ${r.data.usual.name} from ${r.data.usual.restaurant}.` : added.message!;
  }

  if (state.options.length) {
    const nth = /^(?:the\s+)?(?:option\s+)?(1|2|3|first|second|third)\b/.exec(t)?.[1];
    const index = nth ? { 1: 0, 2: 1, 3: 2, first: 0, second: 1, third: 2 }[nth]! : -1;
    const byName = words.length
      ? state.options.find((o) => words.every((w) => o.name.toLowerCase().includes(w)))
      : undefined;
    const pick = state.options[index] ?? byName ?? (p.yes ? state.options[0] : undefined);
    if (pick) return add(pick, nth ? (state.quantity ?? 1) : (p.quantity ?? state.quantity ?? 1));
  }

  const named = (ws: string[]) =>
    ws.length ? lines.filter((l) => ws.some((w) => l.name.toLowerCase().includes(w))) : [];
  const isRemove = /\b(remove|delete|take out)\b/.test(t);
  const isSwap =
    /\b(swap|replace|change|instead)\b/.test(t) ||
    (/\b(less spicy|more spicy|spicier|cheaper|expensive|something else|different)\b/.test(t) &&
      lines.length > 0 &&
      !words.length);
  const isSetQty =
    p.quantity !== undefined &&
    !words.length &&
    !p.cuisine &&
    !p.spicy &&
    p.maxTotal === undefined &&
    (REF.test(t) || /\b(make|quantity|just|only|actually|more)\b/.test(t));

  const more = /\bmore\b/.test(t);

  if (isRemove || isSwap || isSetQty) {
    if (!lines.length)
      return ask(state, 'Your cart is empty, so I am not sure what to change. Which dish would you like?');
    const [fromText, ...toText] = t.split(/\b(?:for|with|to|se)\b/);
    const hits = named(dishWords(isSwap ? fromText : t));
    const target = hits.length === 1 ? hits[0] : !hits.length && lines.length === 1 ? lines[0] : null;
    if (!target)
      return ask(state, `Which one do you mean: ${(hits.length ? hits : lines).map((l) => l.name).join(' or ')}?`);

    if (isRemove) {
      await host.call('update_cart_item', { dish_id: target.dish_id, quantity: 0 });
      return `Removed ${target.name}.`;
    }
    if (isSetQty && !isSwap) {
      await host.call('update_cart_item', {
        dish_id: target.dish_id,
        quantity: target.quantity * Number(more) + p.quantity!,
      });
      return `${target.name} is now × ${target.quantity * Number(more) + p.quantity!}.`;
    }

    const wanted = toText.length ? dishWords(toText.join(' ')) : [];
    const f: Record<string, unknown> = {
      ...(wanted.length && { query: wanted.join(' ') }),
      ...(p.vegOnly && { veg_only: true }),
    };
    if (p.mild) f.max_spice = target.spice_level - 1;
    if (p.spicy) f.min_spice = Math.min(5, target.spice_level + 1);
    if (/\b(cheaper|expensive)\b/.test(t)) f.max_price = target.unit_price - 1;
    else if (state.maxTotal)
      f.max_price = Math.max(1, Math.floor((state.maxTotal - cart.total + target.line_total) / target.quantity));
    const menu =
      p.mild && target.spice_level === 0
        ? null
        : await host.call('get_menu', { restaurant_id: cart.restaurant.restaurant_id, ...f });
    const base = (n: string) => n.replace(/ \((Regular|Large|Combo|Special)\)$/, '');
    const to =
      menu?.ok &&
      (menu.data.dishes.find((d: any) => base(d.name) !== base(target.name)) ??
        menu.data.dishes.find((d: any) => d.dish_id !== target.dish_id));
    if (!to)
      return ask(
        state,
        `${cart.restaurant.name} has nothing that fits that swap. Should I look at another restaurant?`,
      );
    const added = await host.call('add_to_cart', { dish_id: to.dish_id, quantity: target.quantity });
    if (!added.ok) return added.message!;
    await host.call('update_cart_item', { dish_id: target.dish_id, quantity: 0 });
    return `Swapped ${target.name} (spice ${target.spice_level}/5) for ${to.name} (spice ${to.spice_level}/5).`;
  }

  const place = /\bfrom\s+(?:the\s+)?([\w' ]+?)(?=\s*(?:,|\.|$|\bwhatever\b|\bunder\b|\bfor\b))/.exec(t)?.[1];
  const quantity = p.quantity ?? state.quantity ?? 1;
  if (place && !/^(anywhere|any|a|there)\b/.test(place)) return fromRestaurant(place);

  const signal =
    words.length ||
    p.cuisine ||
    p.spicy ||
    p.nonVeg ||
    /\b(cheap|cheapest)\b/.test(t) ||
    p.mild ||
    p.maxEta ||
    p.maxTotal ||
    p.avoid.length ||
    p.jain ||
    absent;
  if (!signal) {
    if (state.asked) {
      state.asked = null;
      return offer({}, 'Here are the top-rated picks that suit you:');
    }
    return ask(state, 'What are you in the mood for: something spicy, a light meal, or a dessert?', p.quantity);
  }
  state.asked = null;

  const cheap = /\b(cheap|cheapest)\b/.test(t);
  const limit = state.maxTotal ?? budget ?? undefined;
  const filters: Record<string, unknown> = {
    ...(words.length && { query: words.join(' ') }),
    ...(p.cuisine && { cuisine: p.cuisine }),
    ...((p.vegOnly || p.jain) && { veg_only: true }),
    ...(p.spicy && { min_spice: 3 }),
    ...(p.mild && { max_spice: 1 }),
    ...(p.maxEta && { max_eta_minutes: p.maxEta }),
    ...(cheap && { sort: 'price' }),
    limit: 20,
  };
  const adding = /\b(also|add|as well)\b/.test(t) && lines.length > 0;
  const priced = limit
    ? { max_price: Math.max(1, Math.floor((limit - (adding && state.maxTotal ? cart.total : 0)) / quantity)) }
    : {};

  if (absent && !words.length)
    return offer({ ...(p.vegOnly && { veg_only: true }) }, `Twiggy has no ${absent} in this menu. You could try:`);
  if (adding) {
    const menu = await host.call('get_menu', {
      restaurant_id: cart.restaurant.restaurant_id,
      ...(words.length && { query: words.join(' ') }),
      ...(state.maxTotal && priced),
    });
    const d = menu.ok && menu.data.dishes[0];
    if (!d)
      return ask(
        state,
        `${cart.restaurant.name} has no safe match for that. One order is one restaurant; should I look elsewhere and replace the cart?`,
      );
    return add({ ...d, restaurant: cart.restaurant.name, restaurant_id: cart.restaurant.restaurant_id }, quantity);
  }

  let found = (await host.call('search_restaurants', { ...filters, ...priced })).data;
  if (!found.total_restaurants && !found.excluded_for_safety.count && priced.max_price && !state.maxTotal) {
    found = (await host.call('search_restaurants', filters)).data;
  }
  const wantsSweet = p.cuisine === 'Desserts';
  const best = rank(toOptions(found), p, wantsSweet || words.length > 0)[0];
  if (best) return add(best, quantity);

  const what = words.join(' ') || (p.cuisine ? `${p.cuisine} food`.replace('Desserts food', 'a dessert') : 'a match');
  const cheapest =
    state.maxTotal && !found.excluded_for_safety.count
      ? toOptions((await host.call('search_restaurants', { ...filters, sort: 'price', limit: 1 })).data)[0]
      : undefined;
  const why = found.excluded_for_safety.count
    ? `I won't add ${what}: every match conflicts with your ${Object.keys(found.excluded_for_safety.reasons)
        .map((r) =>
          r.replace(/^(\w+):(.*)$/, (_m, k, v) => (k === 'diet' ? `${v} diet` : `${v.replace('_', ' ')} allergy`)),
        )
        .join(' and ')}.`
    : `I couldn't find ${what} in ${found.city}${p.maxEta ? ` within ${p.maxEta} min` : ''}${state.maxTotal ? ` within your ₹${state.maxTotal} limit${quantity > 1 ? ` for ${quantity}` : ''}` : ''}.${cheapest ? ` The cheapest is ₹${cheapest.price * quantity}${quantity > 1 ? ` for ${quantity}` : ''}. Say "no limit" and ask again to lift the limit.` : ''}`;
  state.quantity = quantity;
  return offer({ ...(p.vegOnly && { veg_only: true }), ...(state.maxTotal && priced) }, `${why} Safe alternatives:`);

  async function add(o: Option, qty: number): Promise<string> {
    const replaced = lines.length && cart.restaurant.restaurant_id !== o.restaurant_id;
    const r = await host.call('add_to_cart', {
      dish_id: o.dish_id,
      quantity: Math.min(50, qty),
      ...(replaced && { replace_cart: true }),
    });
    if (!r.ok) return r.message!;
    state.options = [];
    state.quantity = null;
    return `Added ${qty} × ${o.name} from ${o.restaurant}.${replaced ? ` This replaced your cart from ${cart.restaurant.name}.` : ''}${note()}`;
  }
  function note(): string {
    const skipped = [...later.map((w) => w.join(' ')), ...(absent ? [`${absent} (not on Twiggy)`] : [])];
    return skipped.length ? ` I add one dish at a time, so not yet added: ${skipped.join(', ')}.` : '';
  }
  async function offer(f: Record<string, unknown>, lead: string): Promise<string> {
    const r = await host.call('search_restaurants', { ...f, limit: 20 });
    state.options = varied(rank(toOptions(r.data), p, p.cuisine === 'Desserts'));
    if (!state.options.length)
      return `${lead.replace(/ (Safe alternatives|You could try):$/, '')} Nothing else fits those limits either. Want to relax the price or time?`;
    return `${lead}\n${list(state.options)}\nWhich one should I add?`;
  }
  async function fromRestaurant(name: string): Promise<string> {
    const r = (await host.call('search_restaurants', { query: name, include_closed: true })).data;
    const clean = (s: string) =>
      s
        .toLowerCase()
        .replace(/[^a-z0-9 ]/g, '')
        .trim();
    const shop =
      r.restaurants.find((x: any) => clean(x.name) === clean(name)) ??
      r.restaurants.find((x: any) => clean(x.name).startsWith(clean(name)));
    if (!shop)
      return offer(
        { ...(p.vegOnly && { veg_only: true }) },
        `There is no "${p.raw.slice(p.raw.toLowerCase().indexOf(name.trim()), p.raw.toLowerCase().indexOf(name.trim()) + name.trim().length)}" in ${r.city}. You could try:`,
      );
    if (!shop.is_open) return offer({ cuisine: shop.cuisine }, `${shop.name} is closed right now. You could try:`);
    const menu = await host.call('get_menu', {
      restaurant_id: shop.restaurant_id,
      ...(words.length && { query: words.join(' ') }),
      ...(p.vegOnly && { veg_only: true }),
    });
    const d = menu.data.dishes[0];
    if (!d) return ask(state, `${shop.name} has no dish that matches and is safe for you. Should I look elsewhere?`);
    const how = words.length ? '' : `${d.name} is their highest-rated dish that suits you (${d.rating}★). `;
    return how + (await add({ ...d, restaurant: shop.name, restaurant_id: shop.restaurant_id }, quantity));
  }
}

/** Sorts by rating and puts desserts last unless they were asked for. */
function rank(opts: any[], p: Parsed, sweetIsFine: boolean): Option[] {
  const score = (o: any) =>
    o.rating -
    (o.cuisine === 'Desserts' && !sweetIsFine ? 10 : 0) +
    (p.spicy ? o.spice * 0.3 : 0) -
    (/\((Large|Combo)\)/.test(o.name) ? 0.2 : 0);
  if (p.nonVeg) opts = opts.filter((o) => o.veg_type === 'nonveg');
  if (/\b(cheap|cheapest)\b/.test(p.text)) return opts.sort((a, b) => a.price - b.price || score(b) - score(a));
  return opts.sort((a, b) => score(b) - score(a) || a.price - b.price);
}
function ask(state: State, question: string, quantity?: number): string {
  state.asked = question;
  if (quantity) state.quantity = quantity;
  return question;
}
export const label = (s: string) =>
  ({
    PLACED: 'placed',
    ACCEPTED: 'accepted',
    PREPARING: 'being prepared',
    OUT_FOR_DELIVERY: 'out for delivery',
    DELIVERED: 'delivered',
    CANCELLED: 'cancelled',
  })[s] ?? s;
