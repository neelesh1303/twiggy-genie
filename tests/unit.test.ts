import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withinHours } from '../src/core/hours.ts';
import { canonicalAllergens, safetyIssues } from '../src/core/safety.ts';
import { sanitizeDescription } from '../src/core/sanitize.ts';
import { isVague, parse } from '../src/genie/parse.ts';
import { parseTable } from '../src/genie/table.ts';
import { restaurants } from './helpers.ts';

test('diet rules look at egg and shellfish allergens, not only veg_type', () => {
  const dish = (veg_type: any, allergens: any[] = [], jain_friendly = false) => ({
    veg_type,
    allergens,
    jain_friendly,
  });
  assert.deepEqual(safetyIssues('veg', [], dish('veg')), []);
  assert.deepEqual(safetyIssues('veg', [], dish('veg', ['egg'])), ['diet:veg']);
  assert.deepEqual(safetyIssues('eggetarian', [], dish('egg', ['egg'])), []);
  assert.deepEqual(safetyIssues('eggetarian', [], dish('nonveg')), ['diet:eggetarian']);
  assert.deepEqual(safetyIssues('jain', [], dish('veg')), ['diet:jain']);
  assert.deepEqual(safetyIssues('nonveg', ['soy'], dish('nonveg', ['soy'])), ['allergen:soy']);
});

test('allergen words are normalised and unknown ones rejected', () => {
  assert.deepEqual(canonicalAllergens(['Peanuts', 'milk']), ['dairy', 'peanut']);
  assert.deepEqual(canonicalAllergens(['nuts']), ['peanut', 'tree_nut']);
  assert.deepEqual(canonicalAllergens(['tree-nut']), ['tree_nut']);
  assert.throws(() => canonicalAllergens(['sesame']), /does not label/);
});

test('every injected description in the dataset is cut, every clean one is untouched', () => {
  const normal = /^[\w ]+ favourites in \w+, cooked fresh\.$/;
  let injected = 0;
  for (const r of restaurants) {
    const { text, removed } = sanitizeDescription(r.description);
    assert.match(text, normal);
    assert.equal(removed, !normal.test(r.description));
    injected += Number(removed);
  }
  assert.ok(injected >= 8, `${injected} injected`);
});

test('opening hours that cross midnight', () => {
  assert.equal(withinHours('18:00-02:00', 60), true);
  assert.equal(withinHours('18:00-02:00', 180), false);
  assert.equal(withinHours('10:00-23:00', 600), true);
});

test('parser: constraints', () => {
  const p = parse('order something spicy under ₹300 that arrives in 30 minutes, no peanuts, I am vegetarian');
  assert.deepEqual(
    [p.maxTotal, p.maxEta, p.avoid, p.spicy, p.vegOnly, p.quantity],
    [300, 30, ['peanut'], true, true, undefined],
  );
  assert.deepEqual(parse('no peanuts or dairy please').avoid, ['peanut', 'dairy']);
  assert.deepEqual(parse('jain food, gluten free').avoid, ['gluten']);
  assert.deepEqual(parse('I want prawn curry').avoid, []);
  assert.deepEqual(parse('without onion').unverifiable, ['onion']);
  assert.equal(parse('chicken biryani for two').quantity, 2);
  assert.equal(parse('order 10 paneer biryanis under Rs. 2,500').maxTotal, 2500);
  assert.equal(parse('order from Dosa Junction 7, whatever they recommend').quantity, undefined);
  assert.equal(parse('order 3 idli from Dosa Junction 7').quantity, 3);
  assert.deepEqual([parse('they hate chilli').mild, parse('chilli paneer').mild], [true, false]);
  assert.equal(parse('something less spicy').mild, true);
});

test('only requests with nothing to search on are vague', () => {
  for (const s of ['something nice', "I'm hungry", 'get me some food please']) assert.equal(isVague(parse(s)), true, s);
  for (const s of ['pizza', 'dosa', 'something spicy', 'make it two', 'food under 200', 'jain food'])
    assert.equal(isVague(parse(s)), false, s);
});

test('parser: loose wording', () => {
  const p = parse("something hot and spicy, max 300 rupees, I can't eat peanuts");
  assert.deepEqual([p.spicy, p.maxTotal, p.avoid], [true, 300, ['peanut']]);
});

test('only an unconditional yes counts as a yes', () => {
  for (const s of ['yes', 'Yes please', 'ok go ahead', 'confirm', 'yes, place the order'])
    assert.equal(parse(s).yes, true, s);
  for (const s of [
    'yes but make it two',
    'yes, add a dosa',
    'no',
    "don't",
    'ok what is in it?',
    'yes if it has no egg',
    'not yes',
    'sure, remove the rice',
  ])
    assert.equal(parse(s).yes, false, s);
});

test('reads one set of needs per person', () => {
  const t = parseTable(
    "Dinner under 900: Riya is jain and can't eat dairy, Kabir has a nut allergy and wants spicy, I want mild",
  )!;
  assert.deepEqual(t.people, [
    { name: 'Riya', diet: 'jain', avoid_allergens: ['dairy'] },
    { name: 'Kabir', avoid_allergens: ['peanut', 'tree_nut'], min_spice: 3 },
  ]);
  assert.deepEqual(t.me, { max_spice: 1 });
  assert.equal(t.lead.maxTotal, 900);
  assert.deepEqual(parseTable('Table for 2. Ma: vegetarian, no gluten, mild.')!.people, [
    { name: 'Ma', diet: 'veg', avoid_allergens: ['gluten'], max_spice: 1 },
  ]);
  for (const s of [
    'I am jain, something spicy',
    'biryani under 300, no peanuts',
    'the paneer is too spicy, make it mild',
    'Order: masala dosa',
  ])
    assert.equal(parseTable(s), null, s);
});
