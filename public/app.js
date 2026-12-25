import { dishArt, lamp, scooter } from './art.js';
import { builder } from './builder.js';
import { tableCards, tableDialog } from './table.js';
import { $, api, calm, chillies, confetti, countTo, el, rupees, vegMark } from './ui.js';

const ALLERGENS = {
  peanut: 'Peanut',
  tree_nut: 'Tree nuts',
  dairy: 'Dairy',
  gluten: 'Gluten',
  soy: 'Soy',
  egg: 'Egg',
  shellfish: 'Shellfish',
};
const DIETS = { veg: 'Vegetarian', jain: 'Jain', eggetarian: 'Eggetarian', nonveg: 'Non-vegetarian' };
const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const STEPS = [
  ['PLACED', 'Placed'],
  ['ACCEPTED', 'Accepted'],
  ['PREPARING', 'Cooking'],
  ['OUT_FOR_DELIVERY', 'On the way'],
  ['DELIVERED', 'Delivered'],
];

let user = null;
let signingUp = true;
let speakReplies = false;
let orderStream = null;
let groupTimer = null;
let sending = false;
let shownTotal = 0;
let knownDishes = new Set();
let demoTimer = null;

function profileFields(u = {}) {
  const select = (name, options, value) =>
    el(
      'select',
      { name },
      Object.entries(options).map(([v, label]) => el('option', { value: v, selected: v === value }, label)),
    );
  return [
    el(
      'label',
      {},
      'Name ',
      el('input', { name: 'name', required: true, maxLength: 60, value: u.name ?? '', autocomplete: 'name' }),
    ),
    el(
      'div',
      { class: 'pair' },
      el('label', {}, 'City ', select('city', Object.fromEntries(CITIES.map((c) => [c, c])), u.city)),
      el('label', {}, 'Diet ', select('diet', DIETS, u.diet)),
    ),
    el(
      'label',
      {},
      'Delivery address ',
      el('input', {
        name: 'address',
        required: true,
        minLength: 5,
        maxLength: 200,
        value: u.address ?? '',
        autocomplete: 'street-address',
      }),
    ),
    el(
      'fieldset',
      { class: 'pills' },
      el('legend', {}, 'Allergies'),
      Object.entries(ALLERGENS).map(([v, label]) =>
        el(
          'label',
          { class: 'check' },
          el('input', { type: 'checkbox', name: 'allergens', value: v, checked: (u.allergens ?? []).includes(v) }),
          label,
        ),
      ),
    ),
    el(
      'label',
      {},
      'Usual budget per order, ₹ (optional) ',
      el('input', { name: 'budget', type: 'number', min: 1, max: 100000, value: u.budget ?? '' }),
    ),
  ];
}
function readProfile(form) {
  const f = new FormData(form);
  return {
    name: f.get('name'),
    city: f.get('city'),
    diet: f.get('diet'),
    address: f.get('address'),
    allergens: f.getAll('allergens'),
    budget: f.get('budget') ? Number(f.get('budget')) : null,
  };
}

function setTab(signup) {
  signingUp = signup;
  $('#tab-signup').ariaSelected = String(signup);
  $('#tab-login').ariaSelected = String(!signup);
  $('#signup-fields').replaceChildren(...(signup ? profileFields() : []));
  $('#auth-submit').textContent = signup ? 'Create account' : 'Log in';
  $('#auth-form .error').textContent = '';
}
$('#tab-signup').onclick = () => setTab(true);
$('#tab-login').onclick = () => setTab(false);
$('#auth-form').onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target;
  const { email, password } = Object.fromEntries(new FormData(form));
  $('#auth-submit').disabled = true;
  try {
    ({ user } = await api('POST', signingUp ? '/api/auth/signup' : '/api/auth/login', {
      email,
      password,
      ...(signingUp && readProfile(form)),
    }));
    await openApp();
  } catch (err) {
    $('.error', form).textContent = err.message;
  }
  $('#auth-submit').disabled = false;
};
$('#logout-btn').onclick = async () => {
  await api('POST', '/api/auth/logout');
  location.reload();
};

const log = $('#log');
const scroll = () => {
  log.scrollTo({ top: log.scrollHeight, behavior: calm() ? 'auto' : 'smooth' });
};
const bubble = (who, text = '') => {
  const b = el('div', { class: `msg ${who}` }, text);
  log.append(b);
  scroll();
  return b;
};

const DOING = {
  search_restaurants: 'Searching kitchens',
  plan_group_meal: 'Matching everyone at the table',
  add_group_meal: 'Adding a dish for each person',
  get_menu: 'Reading the menu',
  add_to_cart: 'Adding to cart',
  update_cart_item: 'Updating the cart',
  view_cart: 'Checking the cart',
  preview_order: 'Checking diet, allergies and price',
  place_order: 'Placing the order',
  track_order: 'Finding your order',
  get_past_orders: 'Remembering past orders',
};
function toolTrace() {
  const label = el('span', {}, 'Thinking');
  const list = el('ol');
  const box = el('details', { class: 'trace busy' }, el('summary', {}, lamp(), label), list);
  const rows = new Map();
  log.append(box);
  scroll();
  return {
    start({ id, name, args }) {
      const row = el(
        'li',
        {},
        el('code', {}, name),
        el('span', { class: 'args' }, Object.keys(args).length ? JSON.stringify(args) : ''),
        el('span', { class: 'result' }, '…'),
      );
      rows.set(id, row);
      list.append(row);
      label.textContent = DOING[name] ?? name.replaceAll('_', ' ');
    },
    finish({ id, ok, summary: text, name }) {
      if (!rows.has(id)) this.start({ id, name, args: {} });
      const cell = $('.result', rows.get(id));
      cell.textContent = text;
      cell.classList.toggle('bad', !ok);
    },
    done(e) {
      box.classList.remove('busy');
      label.textContent = `${rows.size} tool call${rows.size === 1 ? '' : 's'} in ${(e.latency_ms / 1000).toFixed(2)}s (${e.mode === 'gate' ? 'confirmation check' : e.mode})`;
      if (!rows.size) box.remove();
    },
    fail() {
      box.classList.remove('busy');
      label.textContent = 'Stopped';
    },
  };
}

function quickReplies(...items) {
  $('#replies').replaceChildren(
    ...items.map(([label, message, kind = '']) => el('button', { class: kind, onclick: () => send(message) }, label)),
  );
}
function ticket({ cart, reasons }) {
  log.append(
    el(
      'article',
      { class: 'ticket' },
      el('header', {}, el('b', {}, cart.restaurant.name), el('span', {}, `${cart.eta_minutes} min`)),
      el(
        'ul',
        {},
        cart.items.map((i) =>
          el(
            'li',
            {},
            dishArt(i.name),
            el('span', {}, `${i.quantity} × ${i.name}${i.added_by.length ? ` for ${i.added_by.join(', ')}` : ''}`),
            el('b', {}, rupees(i.line_total)),
          ),
        ),
      ),
      el('footer', {}, el('span', {}, `To ${cart.delivery_address}`), el('b', {}, rupees(cart.total))),
      reasons.length
        ? el(
            'p',
            { class: 'warn' },
            `${reasons.includes('above_2000') ? 'Above ₹2,000' : ''}${reasons.length > 1 ? ' and ' : ''}${reasons.includes('over_budget') ? `over your ${rupees(cart.budget)} budget` : ''}. Genie will ask you twice.`,
          )
        : null,
    ),
  );
  const one = cart.items.length === 1 && cart.items[0];
  quickReplies(
    [`Place order, ${rupees(cart.total)}`, 'yes', 'go'],
    ...(one ? [[`Make it ${one.quantity + 1}`, `make it ${one.quantity + 1}`]] : []),
    ...(one && one.spice_level > 0 ? [['Less spicy', 'make it less spicy']] : []),
    ...(one ? [['Cheaper', 'something cheaper']] : []),
    ['Not now', 'no'],
  );
  scroll();
}
function optionCards(options) {
  log.append(
    el(
      'div',
      { class: 'options' },
      options.map((o, i) =>
        el(
          'button',
          { onclick: () => send(String(i + 1)), 'aria-label': `Add ${o.name}, ${rupees(o.price)}` },
          dishArt(o.name),
          el('b', {}, o.name),
          el('small', {}, o.restaurant),
          chillies(o.spice ?? 0),
          el('span', { class: 'meta' }, el('strong', {}, rupees(o.price)), `${o.eta_minutes} min`),
        ),
      ),
    ),
  );
  scroll();
}

/** Sends a chat message and renders the streamed events as they arrive. */
async function send(message) {
  if (sending || !message.trim()) return;
  sending = true;
  toggleBuilder(false);
  quickReplies();
  log.querySelectorAll('.options button, .tables button').forEach((b) => {
    b.disabled = true;
  });
  bubble('user', message);
  const trace = toolTrace();
  let reply = null;
  let spoken = '';
  let inTicket = false;
  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    if (!res.ok) throw new Error((await res.json()).error.message);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const parts = (buffer + value).split('\n\n');
      buffer = parts.pop();
      for (const part of parts) {
        const e = JSON.parse(part.slice(6));
        if (e.type === 'text') {
          spoken += e.delta;
          if (inTicket) continue;
          reply ??= bubble('genie');
          reply.textContent += e.delta;
          scroll();
        } else if (e.type === 'tool') trace.start(e);
        else if (e.type === 'tool_result') trace.finish(e);
        else if (e.type === 'cart') renderCart(e.cart);
        else if (e.type === 'preview') {
          ticket(e);
          inTicket = true;
        } else if (e.type === 'options' || e.type === 'tables') {
          if (reply)
            reply.textContent = reply.textContent
              .replace(/^\d\. .*\n?/gm, '')
              .replace('Which one should I add?', '')
              .trim();
          if (e.type === 'options') optionCards(e.options);
          else {
            log.append(tableCards(e.plans, DIETS, send));
            scroll();
          }
        } else if (e.type === 'second_ask')
          quickReplies([`Yes, really order ${rupees(e.total)}`, 'yes', 'go'], ['No, stop', 'no']);
        else if (e.type === 'order') {
          refreshCart();
          follow(e.order);
          confetti();
        } else if (e.type === 'done') trace.done(e);
        else if (e.type === 'error') {
          trace.fail();
          bubble('genie error-msg', e.message);
        }
      }
    }
    if (speakReplies) speak(spoken);
  } catch (err) {
    trace.fail();
    bubble('genie error-msg', err.message || 'Connection lost. Please try again.');
  }
  sending = false;
}
$('#composer').onsubmit = (e) => {
  e.preventDefault();
  if (sending) return;
  const input = $('#message');
  send(input.value);
  input.value = '';
};
$('#new-btn').onclick = async () => {
  await api('POST', '/api/chat/reset');
  log.replaceChildren();
  greet();
};

function toggleBuilder(open) {
  $('#builder').hidden = !open;
  $('#build-btn').ariaExpanded = String(open);
}
$('#build-btn').onclick = () => {
  toggleBuilder($('#builder').hidden);
  scroll();
};

const openTable = tableDialog({ diets: DIETS, allergens: ALLERGENS, send });
$('#table-btn').onclick = openTable;

async function greet() {
  quickReplies();
  log.append(
    el(
      'div',
      { class: 'hello' },
      lamp(),
      el(
        'div',
        {},
        el('h1', {}, `Hi ${user.name}, what’s the craving?`),
        el('p', { class: 'muted' }, 'Build it below, or just type.'),
      ),
    ),
  );
  toggleBuilder(true);
  const s = await api('GET', '/api/suggestions').catch(() => null);
  if (!s || log.querySelector('.user')) return;
  $('.hello .muted', log).textContent =
    `${s.weather ? `${Math.round(s.weather.temp)}°C${s.weather.rain ? ' and raining' : ''} in ${user.city}. ` : ''}Build your ${s.slot} below, or just type.`;
  quickReplies(...s.prompts.map((p) => [p, p]));
}

const refreshCart = async () => renderCart(await api('GET', '/api/cart'));
async function setQty(id, quantity) {
  try {
    renderCart(await api('PUT', `/api/cart/items/${id}`, { quantity }));
  } catch {
    refreshCart();
  }
}
function renderCart(c) {
  const box = $('#cart');
  const count = c.items.reduce((n, i) => n + i.quantity, 0);
  updateSheet(count ? `${count} item${count === 1 ? '' : 's'}, ${rupees(c.total)}` : '');
  if (!c.items.length) {
    clearInterval(groupTimer);
    groupTimer = null;
    shownTotal = 0;
    knownDishes = new Set();
    box.replaceChildren(
      el('h2', {}, 'Your cart'),
      el(
        'div',
        { class: 'empty' },
        dishArt('salad'),
        el('p', { class: 'muted' }, 'Nothing here yet. Dishes land here as Genie adds them.'),
      ),
    );
    return;
  }
  const total = el('dd', { class: 'total' });
  box.replaceChildren(
    ...[
      el('h2', {}, 'Your cart'),
      el('p', { class: 'muted' }, c.restaurant.name),
      el(
        'ul',
        {},
        c.items.map((i) =>
          el(
            'li',
            { class: knownDishes.has(i.dish_id) ? '' : 'fresh' },
            dishArt(i.name),
            el(
              'div',
              { class: 'dish' },
              el('span', {}, vegMark(i.veg_type), i.name),
              chillies(i.spice_level),
              i.added_by.length ? el('small', {}, `For ${i.added_by.join(', ')}`) : null,
            ),
            el(
              'div',
              { class: 'qty' },
              el(
                'button',
                { 'aria-label': `One less ${i.name}`, onclick: () => setQty(i.dish_id, i.quantity - 1) },
                '−',
              ),
              el('span', {}, String(i.quantity)),
              el(
                'button',
                { 'aria-label': `One more ${i.name}`, onclick: () => setQty(i.dish_id, Math.min(50, i.quantity + 1)) },
                '+',
              ),
            ),
            el('b', {}, rupees(i.line_total)),
          ),
        ),
      ),
      c.budget ? budgetBar(c.total, c.budget) : null,
      el(
        'dl',
        {},
        el('dt', {}, 'Total'),
        total,
        el('dt', {}, 'Arrives in'),
        el('dd', {}, `${c.eta_minutes} min`),
        el('dt', {}, 'To'),
        el('dd', {}, c.delivery_address),
      ),
      el(
        'div',
        { class: 'row' },
        el('button', { onclick: openGroup }, 'Order with friends'),
        el(
          'button',
          {
            class: 'primary',
            onclick: () => {
              openSheet(false);
              send('show my cart');
            },
          },
          'Review order',
        ),
      ),
    ].filter(Boolean),
  );
  countTo(total, shownTotal, c.total);
  shownTotal = c.total;
  knownDishes = new Set(c.items.map((i) => i.dish_id));
}
function budgetBar(total, budget) {
  const over = total > budget;
  const fill = el('i');
  fill.style.width = `${Math.min(100, (total / budget) * 100)}%`;
  return el(
    'div',
    { class: `budget${over ? ' over' : ''}` },
    el('div', { class: 'bar' }, fill),
    el(
      'small',
      {},
      over
        ? `${rupees(total - budget)} over your ${rupees(budget)} budget`
        : `${rupees(budget - total)} left of ${rupees(budget)}`,
    ),
  );
}

let sheetCart = '';
let sheetOrder = '';
function updateSheet(cartText = sheetCart, orderText = sheetOrder) {
  sheetCart = cartText;
  sheetOrder = orderText;
  const btn = $('#sheet-btn');
  btn.hidden = !cartText && !orderText;
  btn.textContent = [cartText && `Cart: ${cartText}`, orderText].filter(Boolean).join('  |  ');
  if (btn.hidden) openSheet(false);
}
function openSheet(open) {
  $('#side').classList.toggle('open', open);
  $('#sheet-btn').ariaExpanded = String(open);
}
$('#sheet-btn').onclick = () => openSheet(!$('#side').classList.contains('open'));

function follow(order) {
  orderStream?.close();
  renderOrder(order);
  let last = order.status;
  orderStream = new EventSource(`/api/orders/${order.order_id}/stream`);
  orderStream.onmessage = (m) => {
    const o = JSON.parse(m.data);
    renderOrder(o);
    if (o.status !== last) {
      last = o.status;
      bubble(
        'status',
        {
          ACCEPTED: `${o.restaurant} accepted your order.`,
          PREPARING: 'Your food is being prepared.',
          OUT_FOR_DELIVERY: `Out for delivery, about ${o.eta_minutes} min away.`,
          DELIVERED: 'Delivered. Enjoy!',
          CANCELLED: 'Order cancelled.',
        }[o.status],
      );
    }
    if (o.status === 'DELIVERED' || o.status === 'CANCELLED') orderStream.close();
  };
}
/** Updates the tracker in place so the scooter glides between statuses. */
function renderOrder(o) {
  const at = STEPS.findIndex(([s]) => s === o.status);
  const box = $('#tracker');
  const cancelled = o.status === 'CANCELLED';
  const finished = cancelled || o.status === 'DELIVERED';
  const title = cancelled ? 'Order cancelled' : finished ? 'Delivered. Enjoy!' : `Arriving in ${o.eta_minutes} min`;
  updateSheet(undefined, finished ? '' : title);
  box.hidden = false;
  let road = $('.road', box);
  if (!road)
    road = el(
      'div',
      { class: 'road' },
      dishArt('chicken bowl'),
      el('div', { class: 'lane' }, scooter()),
      el('span', { class: 'home' }),
    );
  const ride =
    o.status === 'DELIVERED'
      ? 1
      : o.status === 'OUT_FOR_DELIVERY'
        ? Math.min(0.95, Math.max(0.05, 1 - o.eta_minutes / o.travel_minutes))
        : 0;
  road.className = `road ${o.status.toLowerCase()}`;
  const parts = [
    el('h2', {}, title),
    el('p', { class: 'muted' }, `${o.restaurant}, ${rupees(o.total)}`),
    cancelled ? null : road,
    cancelled
      ? null
      : el(
          'ol',
          {},
          STEPS.map(([, label], i) => el('li', { class: i < at ? 'past' : i === at ? 'now' : '' }, label)),
        ),
    o.can_cancel
      ? el(
          'button',
          {
            onclick: async () => {
              try {
                renderOrder(await api('POST', `/api/orders/${o.order_id}/cancel`));
              } catch (e) {
                bubble('status', e.message);
              }
            },
          },
          'Cancel order',
        )
      : null,
  ].filter(Boolean);
  if (road.isConnected && !cancelled) {
    [...box.children].filter((n) => n !== road).forEach((n) => n.remove());
    const i = parts.indexOf(road);
    road.before(...parts.slice(0, i));
    road.after(...parts.slice(i + 1));
  } else box.replaceChildren(...parts);
  requestAnimationFrame(() => $('.lane', road).style.setProperty('--ride', String(ride)));
}

document.querySelectorAll('dialog .close').forEach((b) => {
  b.onclick = () => b.closest('dialog').close();
});
$('#profile-btn').onclick = () => {
  $('#profile-fields').replaceChildren(...profileFields(user));
  $('#profile-dialog').showModal();
};
$('#profile-form').onsubmit = async (e) => {
  e.preventDefault();
  try {
    ({ user } = await api('PATCH', '/api/me', readProfile(e.target)));
    showProfile();
    refreshCart();
    $('#profile-dialog').close();
  } catch (err) {
    $('.error', e.target).textContent = err.message;
  }
};
function showProfile() {
  $('#profile-btn').textContent = [
    DIETS[user.diet],
    ...user.allergens.map((a) => `no ${ALLERGENS[a].toLowerCase()}`),
    user.city,
  ].join(' · ');
}
$('#connect-btn').onclick = () => $('#connect-dialog').showModal();
$('#token-btn').onclick = async () => {
  const { token } = await api('POST', '/api/mcp-token');
  const url = `${location.origin}/mcp`;
  $('#cfg-url').textContent = JSON.stringify(
    { mcpServers: { twiggy: { url, headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2,
  );
  $('#cfg-claude').textContent = JSON.stringify(
    {
      mcpServers: {
        twiggy: {
          command: 'npx',
          args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${AUTH}'],
          env: { AUTH: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
  $('#token-out').hidden = false;
};
async function openGroup() {
  const { code } = await api('POST', '/api/group');
  $('#group-link').value = `${location.origin}/g/${code}`;
  $('#group-dialog').showModal();
  clearInterval(groupTimer);
  groupTimer = setInterval(refreshCart, 4000);
}
$('#copy-link').onclick = async (e) => {
  await navigator.clipboard.writeText($('#group-link').value).catch(() => $('#group-link').select());
  e.target.textContent = 'Copied';
  setTimeout(() => {
    e.target.textContent = 'Copy link';
  }, 1500);
};

const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
if (Recognition) {
  const mic = $('#mic');
  mic.hidden = false;
  let active = null;
  mic.onclick = () => {
    if (active) {
      active.stop();
      return;
    }
    speechSynthesis.cancel();
    active = new Recognition();
    active.lang = 'en-IN';
    active.interimResults = true;
    mic.classList.add('on');
    let heard = '';
    active.onresult = (e) => {
      heard = [...e.results].map((r) => r[0].transcript).join('');
      $('#message').value = heard;
    };
    active.onerror = (e) => {
      if (e.error !== 'aborted' && e.error !== 'no-speech')
        bubble('status', 'Voice input is not available here. Check microphone permission, or type instead.');
    };
    active.onend = () => {
      mic.classList.remove('on');
      active = null;
      if (heard) {
        $('#message').value = '';
        setSpeak(true);
        send(heard);
      }
    };
    active.start();
  };
}
function setSpeak(on) {
  speakReplies = on;
  $('#speak-btn').ariaPressed = String(on);
  $('#speak-btn').textContent = `Read aloud: ${on ? 'on' : 'off'}`;
  if (!on) speechSynthesis.cancel();
}
$('#speak-btn').onclick = () => setSpeak(!speakReplies);
function speak(text) {
  const u = new SpeechSynthesisUtterance(text.replaceAll('₹', 'rupees ').replaceAll('×', '').replaceAll('•', ''));
  u.lang = 'en-IN';
  speechSynthesis.cancel();
  speechSynthesis.speak(u);
}

function setTheme(dark) {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  localStorage.setItem('theme', dark ? 'dark' : 'light');
  $('#theme-btn').textContent = dark ? 'Light mode' : 'Dark mode';
}
$('#theme-btn').onclick = () => setTheme(document.documentElement.dataset.theme !== 'dark');
setTheme(
  (localStorage.getItem('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark',
);

function playDemo() {
  const wishes = [
    ['something spicy under 300', 'Chilli noodles'],
    ['dosa in 30 minutes, no peanuts', 'Dosa'],
    ['10 paneer biryanis for the office', 'Biryani'],
    ['something sweet, no nuts', 'Dessert'],
  ];
  let i = 0;
  const show = () => {
    const [text, dish] = wishes[i++ % wishes.length];
    $('#demo-text').replaceChildren(el('span', {}, text));
    $('#demo-dish').replaceChildren(dishArt(dish));
  };
  show();
  if (!calm()) demoTimer = setInterval(show, 2800);
}

async function openApp() {
  $('#auth').hidden = true;
  $('#app').hidden = false;
  clearInterval(demoTimer);
  showProfile();
  builder($('#builder'), send, openTable);
  await refreshCart();
  const { history } = await api('GET', '/api/chat');
  if (history.length) {
    history.forEach((m) => bubble(m.role === 'user' ? 'user' : 'genie', m.content));
    if (/reply "yes"/i.test(history.at(-1).content)) quickReplies(['Yes, place it', 'yes', 'go'], ['Not now', 'no']);
  } else greet();
  const { orders } = await api('GET', '/api/orders');
  if (orders[0] && !['DELIVERED', 'CANCELLED'].includes(orders[0].status))
    follow(await api('GET', `/api/orders/${orders[0].order_id}`));
  $('#message').focus();
}
try {
  ({ user } = await api('GET', '/api/me'));
  await openApp();
} catch {
  $('#app').hidden = true;
  $('#auth').hidden = false;
  setTab(true);
  playDemo();
}
