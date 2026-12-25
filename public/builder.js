import { dishArt } from './art.js';
import { api, el, rupees } from './ui.js';

const CRAVINGS = [
  ['Biryani', { query: 'biryani' }, 'biryani'],
  ['Dosa', { query: 'dosa' }, 'dosa'],
  ['Chinese', { cuisine: 'Chinese' }, 'chinese food'],
  ['North Indian', { cuisine: 'North Indian' }, 'north indian food'],
  ['Street food', { cuisine: 'Street Food' }, 'street food'],
  ['Healthy', { cuisine: 'Healthy' }, 'healthy food'],
  ['Seafood', { cuisine: 'Seafood' }, 'seafood'],
  ['Dessert', { cuisine: 'Desserts' }, 'dessert'],
];
const SPICE = [
  ['Mild', { max_spice: 1 }, 'mild'],
  ['Any spice', {}, ''],
  ['Spicy', { min_spice: 3 }, 'spicy'],
];
const NO_LIMIT = 700;
const ANY_TIME = 75;

/** Turns taps and sliders into a sentence and counts matching dishes live. */
export function builder(root, send, openTable) {
  const pick = { craving: null, spice: SPICE[1], price: 400, time: 45 };
  let request = 0;
  let timer;

  const sentence = () => {
    const [, , what] = pick.craving ?? [null, null, ''];
    const first = [pick.spice[2], what || (pick.spice[2] ? '' : 'something')].filter(Boolean).join(' ');
    return `${first}${what || !pick.spice[2] ? '' : ' food'}${pick.price < NO_LIMIT ? ` under ₹${pick.price}` : ''}${pick.time < ANY_TIME ? ` in ${pick.time} minutes` : ''}${pick.price < NO_LIMIT ? '' : ', no price limit'}`;
  };
  const line = el('p', { class: 'wish' });
  const go = el('button', { class: 'primary big', onclick: () => send(sentence()) });
  const tiles = CRAVINGS.map((c) =>
    el(
      'button',
      {
        class: 'tile',
        'aria-pressed': 'false',
        onclick: () => {
          pick.craving = pick.craving === c ? null : c;
          update();
        },
      },
      dishArt(c[0]),
      c[0],
    ),
  );
  const spices = SPICE.map((s) =>
    el(
      'button',
      {
        'aria-pressed': 'false',
        onclick: () => {
          pick.spice = s;
          update();
        },
      },
      s[0],
    ),
  );
  const slider = (key, min, max, step, name) => {
    const out = el('output');
    const input = el('input', {
      type: 'range',
      min,
      max,
      step,
      'aria-label': name,
      oninput: () => {
        pick[key] = Number(input.value);
        update();
      },
    });
    input.value = pick[key];
    return {
      out,
      input,
      box: el('label', { class: 'slide' }, el('span', {}, name, out), input),
      fill: () => input.style.setProperty('--fill', `${((pick[key] - min) / (max - min)) * 100}%`),
    };
  };
  const price = slider('price', 100, NO_LIMIT, 50, 'Budget');
  const time = slider('time', 20, ANY_TIME, 5, 'Time');

  function update() {
    tiles.forEach((t, i) => {
      t.ariaPressed = String(CRAVINGS[i] === pick.craving);
    });
    spices.forEach((t, i) => {
      t.ariaPressed = String(SPICE[i] === pick.spice);
    });
    price.out.textContent = pick.price < NO_LIMIT ? `up to ${rupees(pick.price)}` : 'no limit';
    time.out.textContent = pick.time < ANY_TIME ? `within ${pick.time} min` : 'any time';
    price.fill();
    time.fill();
    line.textContent = `“${sentence()}”`;
    clearTimeout(timer);
    timer = setTimeout(count, 180);
  }
  async function count() {
    const mine = ++request;
    const q = new URLSearchParams({
      ...pick.craving?.[1],
      ...pick.spice[1],
      limit: 50,
      ...(pick.price < NO_LIMIT && { max_price: pick.price }),
      ...(pick.time < ANY_TIME && { max_eta_minutes: pick.time }),
    });
    const found = await api('GET', `/api/restaurants?${q}`).catch(() => null);
    if (mine !== request) return;
    const n = found?.restaurants.reduce((s, r) => s + r.matching_dishes, 0);
    go.disabled = n === 0;
    go.textContent = n === undefined ? 'Find it' : n ? `Pick the best of ${n}` : 'No safe match, loosen it a bit';
  }
  root.replaceChildren(
    el('div', { class: 'tiles' }, tiles),
    el(
      'div',
      { class: 'dials' },
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Spice' }, spices),
      price.box,
      time.box,
    ),
    el('div', { class: 'cast' }, line, go),
    el(
      'p',
      { class: 'together' },
      'Eating together with different diets or allergies? ',
      el('button', { onclick: openTable }, 'Feed the table'),
    ),
  );
  update();
}
