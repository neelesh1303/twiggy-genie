import { dishArt } from './art.js';
import { $, el, rupees, vegMark } from './ui.js';

const STORE = 'twiggy-table';
const SPICE = { any: 'Any spice', mild: 'Mild', spicy: 'Spicy' };
const DIET_WORDS = { veg: 'vegetarian', jain: 'jain', eggetarian: 'eggetarian', nonveg: 'non-veg' };
const ALLERGEN_WORDS = { tree_nut: 'tree nuts' };

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(STORE)) ?? [];
  } catch {
    return [];
  }
};

/** Collects each person's needs in a dialog and sends them as one ordinary chat message. */
export function tableDialog({ diets, allergens, send }) {
  const dialog = $('#table-dialog');
  const list = $('#people');

  const select = (name, label, options, value) =>
    el(
      'label',
      {},
      label,
      el(
        'select',
        { name },
        Object.entries(options).map(([v, text]) => el('option', { value: v, selected: v === value }, text)),
      ),
    );
  const addPerson = (p = {}) => {
    const row = el(
      'fieldset',
      { class: 'person' },
      el(
        'div',
        { class: 'person-top' },
        el(
          'label',
          {},
          'Name',
          el('input', {
            name: 'name',
            required: true,
            maxLength: 20,
            pattern: '[\\p{L}]+',
            title: 'One word, letters only',
            value: p.name ?? '',
          }),
        ),
        select('diet', 'Diet', diets, p.diet ?? 'veg'),
        select('spice', 'Spice', SPICE, p.spice ?? 'any'),
        el(
          'button',
          {
            type: 'button',
            'aria-label': 'Remove this person',
            onclick: () => {
              row.remove();
              refresh();
            },
          },
          '×',
        ),
      ),
      el(
        'div',
        { class: 'pills', role: 'group', 'aria-label': 'Allergies' },
        Object.entries(allergens).map(([v, label]) =>
          el(
            'label',
            { class: 'check' },
            el('input', { type: 'checkbox', name: 'allergen', value: v, checked: (p.allergens ?? []).includes(v) }),
            label,
          ),
        ),
      ),
    );
    list.append(row);
    refresh();
    return row;
  };
  const refresh = () => {
    $('#add-person').hidden = list.children.length >= 6;
    $('#table-go').disabled = !list.children.length;
  };
  const read = () =>
    [...list.children].map((row) => ({
      name: $('[name=name]', row).value.trim(),
      diet: $('[name=diet]', row).value,
      spice: $('[name=spice]', row).value,
      allergens: [...row.querySelectorAll('[name=allergen]:checked')].map((c) => c.value),
    }));

  $('#add-person').onclick = () => $('[name=name]', addPerson()).focus();
  $('#table-form').onsubmit = () => {
    const people = read();
    try {
      localStorage.setItem(STORE, JSON.stringify(people));
    } catch {}
    const total = $('#table-total').value;
    const clauses = people.map((p) =>
      [
        `${p.name}: ${DIET_WORDS[p.diet]}`,
        ...p.allergens.map((a) => `no ${ALLERGEN_WORDS[a] ?? a}`),
        ...(p.spice === 'any' ? [] : [p.spice]),
      ].join(', '),
    );
    send(`Feed the table${total ? ` under ₹${total}` : ''}. ${clauses.join('. ')}.`);
  };
  return () => {
    list.replaceChildren();
    const saved = load();
    (saved.length ? saved : [{}]).forEach(addPerson);
    dialog.showModal();
  };
}

export function tableCards(plans, diets, send) {
  return el(
    'div',
    { class: 'tables' },
    plans.map((p, i) =>
      el(
        'article',
        { class: 'ticket' },
        el('header', {}, el('b', {}, p.restaurant), el('span', {}, `${p.eta_minutes} min`)),
        el(
          'ul',
          {},
          p.meals.map((m) =>
            el(
              'li',
              {},
              dishArt(m.dish.name),
              el(
                'div',
                { class: 'dish' },
                el('b', {}, m.name),
                el('span', {}, vegMark(m.dish.veg_type), m.dish.name),
                el(
                  'small',
                  {},
                  [diets[m.diet], ...m.avoid_allergens.map((a) => `no ${a.replace('_', ' ')}`)].join(', '),
                ),
              ),
              rupees(m.dish.price),
            ),
          ),
        ),
        el('button', { class: 'primary', onclick: () => send(String(i + 1)) }, `Feed everyone, ${rupees(p.total)}`),
      ),
    ),
  );
}
