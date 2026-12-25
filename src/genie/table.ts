import type { Diet } from '../core/types.ts';
import type { Person } from '../services/table.ts';
import { parse, type Parsed } from './parse.ts';

export interface Table {
  lead: Parsed;
  people: Person[];
  me: Omit<Person, 'name' | 'diet'>;
  unverifiable: string[];
}

const CLAUSE =
  /(?<![\p{L}'])(\p{L}{1,20})(?:\s*:|(?=\s+(?:is|am|eats?|has|have|can'?t|cannot|needs?|wants?|likes?|hates?|doesn'?t|does not|only eats)\b))/giu;
const NOT_A_NAME = new Set(
  (
    'and but or who she he they it its that this these which also total table budget everyone everybody all food something anything ' +
    'we us you there what how dish dishes order dinner lunch breakfast meal people friends friend guests one two three only ' +
    'restaurant restaurants delivery price if when then so not never usually always must limit time note'
  ).split(' '),
);
const TOGETHER = /\b(table|together|both of us|all of us|each of us|for (?:us|two|three|four|five|[2-9])|everyone)\b/i;

function dietOf(p: Parsed): Diet | undefined {
  if (p.jain) return 'jain';
  if (/\begg[ie]tarian\b/.test(p.text)) return 'eggetarian';
  if (p.vegOnly) return 'veg';
  return p.nonVeg ? 'nonveg' : undefined;
}
const needs = (p: Parsed) => ({
  ...(p.avoid.length && { avoid_allergens: p.avoid }),
  ...(p.spicy && { min_spice: 3 }),
  ...(p.mild && { max_spice: 1 }),
  ...(p.maxTotal && { max_price: p.maxTotal }),
});

/** Splits "Riya is jain, Kabir has a nut allergy" into one set of needs per person, or returns null. */
export function parseTable(message: string): Table | null {
  const text = message.normalize('NFKC').replace(/[’`]/g, "'");
  const starts = [...text.matchAll(CLAUSE)].filter((m) => !NOT_A_NAME.has(m[1].toLowerCase()));
  if (!starts.length) return null;
  const said = new Map<string, string>();
  starts.forEach((m, i) => {
    const key = /^(i|me|myself)$/i.test(m[1]) ? 'me' : m[1][0].toUpperCase() + m[1].slice(1);
    const clause = text.slice(m.index + m[0].length, starts[i + 1]?.index);
    said.set(key, `${said.get(key) ?? ''} ${clause}`);
  });
  const mine = parse(said.get('me') ?? '');
  said.delete('me');
  const parsed = [...said].map(([name, clause]) => ({ name, p: parse(clause) }));
  const people = parsed.map(({ name, p }) => ({ name, ...(dietOf(p) && { diet: dietOf(p) }), ...needs(p) }));
  const specific = parsed.filter(({ p }, i) => Object.keys(people[i]).length > 1 || p.unverifiable.length).length;
  if (!specific || (specific < 2 && !TOGETHER.test(text))) return null;
  return {
    lead: parse(text.slice(0, starts[0].index)),
    people,
    me: needs(mine),
    unverifiable: [...new Set([mine, ...parsed.map((x) => x.p)].flatMap((p) => p.unverifiable))],
  };
}

/** Words the result of a group plan, including who makes it impossible and what would help. */
export function tableText(d: any, asked: number, maxTotal: number | null): string {
  if (d.plans.length) {
    const lines = d.plans.map(
      (p: any, i: number) =>
        `${i + 1}. ${p.restaurant}, ₹${p.total}, about ${p.eta_minutes} min: ${p.meals.map((m: any) => `${m.name} gets ${m.dish.name}`).join('; ')}`,
    );
    return `I checked ${d.checked} open restaurants in ${d.city}. ${d.works_for_everyone} can feed all ${asked + 1} of you safely.\n${lines.join('\n')}\nWhich one should I add?`;
  }
  if (d.works_for_everyone)
    return `Everyone can eat together, but not within ₹${maxTotal}. The cheapest safe table costs ₹${d.cheapest_total}. Shall I raise the limit?`;
  const [tight] = d.hardest_to_match;
  return `None of the ${d.checked} open restaurants in ${d.city} can feed everyone safely. ${
    tight
      ? `${tight.name}'s needs are the hardest to match: without them, ${tight.restaurants_without_them} would work. A separate order for ${tight.name} may be best.`
      : 'Try fewer limits, or order separately.'
  }`;
}

/** Reads which listed plan the user chose, or -1. */
export function pickedPlan(p: Parsed, count: number): number {
  const nth = /^(?:the\s+)?(?:option\s+)?(1|2|3|first|second|third)\b(?:\s+one)?\W*$/.exec(p.text)?.[1];
  const i = nth ? { 1: 0, 2: 1, 3: 2, first: 0, second: 1, third: 2 }[nth]! : count === 1 && p.yes ? 0 : -1;
  return i < count ? i : -1;
}
