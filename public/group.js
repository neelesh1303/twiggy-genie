import { dishArt } from './art.js';
import { $, api, chillies, el, rupees, vegMark } from './ui.js';

document.documentElement.dataset.theme = localStorage.getItem('theme') ?? 'light';

const code = location.pathname.split('/').pop();
const name = $('#name');
name.value = sessionStorage.getItem('name') ?? '';

function render(g) {
  $('#name-row').hidden = !g.open;
  if (!g.open) {
    $('#title').textContent = `${g.host}'s group order is closed`;
    $('#sub').textContent = 'The order was placed or the cart was cleared.';
    $('#menu').replaceChildren();
    $('#so-far').replaceChildren();
    return;
  }
  $('#title').textContent = `Join ${g.host}'s order`;
  $('#sub').textContent = `${g.restaurant}. Only dishes that are safe for ${g.host} are listed.`;
  $('#so-far').replaceChildren(
    el('h2', {}, `So far: ${rupees(g.total)}`),
    el(
      'ul',
      {},
      g.items.map((i) =>
        el('li', {}, `${i.quantity} × ${i.name}${i.added_by.length ? ` (${i.added_by.join(', ')})` : ''}`),
      ),
    ),
  );
  $('#menu').replaceChildren(
    ...g.menu.map((d) =>
      el(
        'li',
        {},
        dishArt(d.name),
        el(
          'div',
          { class: 'dish' },
          el('span', {}, vegMark(d.veg_type), d.name),
          chillies(d.spice_level),
          d.allergens.length ? el('small', {}, `Contains ${d.allergens.join(', ').replaceAll('_', ' ')}`) : null,
        ),
        el('b', {}, rupees(d.price)),
        el('button', { onclick: () => add(d.dish_id) }, 'Add'),
      ),
    ),
  );
}
async function add(dish_id) {
  $('#note').textContent = '';
  if (!name.value.trim()) {
    $('#note').textContent = 'Enter your name first.';
    name.focus();
    return;
  }
  sessionStorage.setItem('name', name.value.trim());
  try {
    render(await api('POST', `/api/group/${code}/items`, { name: name.value.trim(), dish_id }));
  } catch (e) {
    $('#note').textContent = e.message;
  }
}
try {
  render(await api('GET', `/api/group/${code}`));
} catch (e) {
  $('#title').textContent = 'Link not available';
  $('#sub').textContent = e.message;
}
