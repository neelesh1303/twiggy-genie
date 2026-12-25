import { ALLERGEN_ALIASES } from '../core/safety.ts';
import type { Allergen } from '../core/types.ts';

export interface Parsed {
  raw: string;
  text: string;
  yes: boolean;
  no: boolean;
  quantity?: number;
  maxTotal?: number;
  noLimit: boolean;
  maxEta?: number;
  avoid: Allergen[];
  unverifiable: string[];
  vegOnly: boolean;
  nonVeg: boolean;
  jain: boolean;
  cuisine?: string;
  spicy: boolean;
  mild: boolean;
}

const NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  couple: 2,
  dozen: 12,
};
const YES =
  /\b(yes|yep|yeah|yup|ok|okay|sure|confirm|confirmed|go ahead|do it|place it|place the order|order it|proceed|done)\b/;
const NO = /\b(no|not|nope|nah|don'?t|do not|cancel|stop|wait|not now)\b/;
const EDIT =
  /\b(but|instead|change|swap|replace|remove|add|make|more|less|also|only|if|after|before|except|unless|first|what|why|how|which|\d+|one|two|three)\b|\?/;

const alias = Object.keys(ALLERGEN_ALIASES)
  .sort((a, b) => b.length - a.length)
  .map((a) => `${a}s?`)
  .join('|');
const LIST = `(?:${alias})(?:\\s*(?:,|/|and|or|&)\\s*(?:any\\s+)?(?:${alias}))*`;
const AVOID = [
  new RegExp(
    `\\b(?:no|without|avoid|avoiding|minus|except|hate|allergic to|allergy to|allergic|(?:don'?t|do not|can'?t|cannot) (?:eat|have))\\s+(?:any\\s+|to\\s+)?(${LIST})\\b(?:\\s+allergy)?`,
    'g',
  ),
  new RegExp(`\\b(${LIST})[\\s-]*(?:free|allergy|allergic|intoleran\\w+)\\b`, 'g'),
];
const OTHER_AVOID =
  /\b(?:no|without|allergic to|allergy to)\s+(onion|garlic|sesame|mustard|mushroom|corn|msg|coconut|tomato|sugar|kiwi|fish)\w*/g;

const CUISINES: [RegExp, string][] = [
  [/\bchinese\b/, 'Chinese'],
  [/\bsouth indian\b|\bbreakfast\b/, 'South Indian'],
  [/\bnorth indian\b|\bpunjabi\b/, 'North Indian'],
  [/\bstreet food\b|\bsnacks?\b/, 'Street Food'],
  [/\bhealthy\b|\blight\b|\bdiet food\b/, 'Healthy'],
  [/\bdesserts?\b|\bsweets?\b/, 'Desserts'],
  [/\bsea ?food\b/, 'Seafood'],
];

/** True when a message gives nothing to search on, such as "something nice". */
export function isVague(p: Parsed): boolean {
  const usable =
    p.cuisine || p.spicy || p.mild || p.jain || p.vegOnly || p.nonVeg || p.maxTotal || p.maxEta || p.avoid.length;
  const rest = p.text
    .replace(/[^a-z' ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  return !usable && rest.length > 0 && rest.every((w) => VAGUE.has(w));
}
const VAGUE = new Set(
  (
    "i i'm im am me my we us get give want need find order bring show some something anything whatever food eat meal dish " +
    'dinner lunch hungry starving nice good tasty yummy great best surprise please to a an the for you like can could would now today tonight really very so'
  ).split(' '),
);

/** Extracts allergies, limits, quantity, preferences and yes or no from one message. */
export function parse(message: string): Parsed {
  let t = ` ${message
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[’`]/g, "'")
    .replace(/\brs\.?\s*|\binr\s*/g, '₹')
    .replace(/(\d),(\d{3})\b/g, '$1$2')} `;
  const out: Parsed = {
    raw: message,
    text: '',
    yes: false,
    no: false,
    noLimit: false,
    avoid: [],
    unverifiable: [],
    vegOnly: false,
    nonVeg: false,
    jain: false,
    spicy: false,
    mild: false,
  };
  out.yes = YES.test(t) && !NO.test(t) && !EDIT.test(t) && t.trim().split(/\s+/).length <= 8;
  out.no = NO.test(t);

  const avoid = new Set<Allergen>();
  for (const re of AVOID) {
    t = t.replace(re, (_m, list: string) => {
      for (const w of list.split(/\s*(?:,|\/|&|\band\b|\bor\b|\bany\b)\s*/)) {
        const key = w.trim();
        (ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/s$/, '')])?.forEach((a) => avoid.add(a));
      }
      return ' ';
    });
  }
  t = t.replace(OTHER_AVOID, (_m, w: string) => {
    out.unverifiable.push(w);
    return ' ';
  });
  if (/\bvegan\b/.test(t)) {
    avoid.add('dairy');
    avoid.add('egg');
    out.vegOnly = true;
  }
  out.avoid = [...avoid];

  t = t.replace(/(?:\b(?:in|within|under|by|than)\s+)?(\d{1,3})\s*(?:-\s*)?(?:min(?:ute)?s?)\b/g, (_m, n) => {
    out.maxEta = Number(n);
    return ' ';
  });
  if (/\bno (price )?limit\b|\bignore (the |my )?(budget|limit)\b|\bbudget (does not|doesn't) matter\b/.test(t))
    out.noLimit = true;
  t = t.replace(
    /\b(?:under|below|less than|within|upto|up to|max(?:imum)?|budget(?: of| is)?|not more than|at most)\s*₹?\s*(\d{2,6})\b(?:\s*(?:rupees|bucks|₹))?/g,
    (_m, n) => {
      out.maxTotal = Number(n);
      return ' ';
    },
  );
  t = t.replace(/₹?\s*(\d{2,6})\s*(?:₹|rupees|rs)?\s*(?:or less|max)\b/g, (_m, n) => {
    out.maxTotal = Number(n);
    return ' ';
  });

  out.jain = /\bjain\b/.test(t);
  out.vegOnly ||= /\b(veg|vegetarian|pure veg)\b/.test(t.replace(/\bnon[\s-]?veg\w*/g, ''));
  t = t.replace(/\b(?:hates?|no|without|less|avoid)\s+(?:chill?i(?:es)?|spice)\b/g, ' mild ');
  out.nonVeg = /\bnon[\s-]?veg\w*/.test(t);
  out.mild = /\b(mild|less spicy|not (too )?spicy|non[\s-]?spicy|no spice)\b/.test(t);
  out.spicy = !out.mild && /\b(spicy|spicier|hot and spicy)\b/.test(t);
  out.cuisine = CUISINES.find(([re]) => re.test(t))?.[1];

  const noShop = t.replace(/\bfrom\s+[^,.]*?\b\d{1,3}\b/g, ' ');
  const forPeople = /\bfor\s+(\d{1,2}|[a-z]+)\b(?:\s+(?:people|persons?|of us))?/.exec(noShop);
  const word = Object.keys(NUMBERS).join('|');
  const qty = new RegExp(`(?:^|[^\\w₹])(\\d{1,2}|${word})\\b`).exec(
    noShop.replace(/\bone (of|that|more like)\b/g, ' '),
  );
  const toNum = (s?: string) => (s ? (NUMBERS[s] ?? (/^\d+$/.test(s) ? Number(s) : undefined)) : undefined);
  out.quantity = toNum(forPeople?.[1]) ?? toNum(qty?.[1]);
  out.text = t.replace(/\s+/g, ' ').trim();
  return out;
}
