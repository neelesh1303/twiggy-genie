import { AppError } from './errors.ts';
import { ALLERGENS, type Allergen, type Diet, type Dish } from './types.ts';

export const ALLERGEN_ALIASES: Record<string, Allergen[]> = {
  peanut: ['peanut'],
  groundnut: ['peanut'],
  nut: ['peanut', 'tree_nut'],
  'tree nut': ['tree_nut'],
  cashew: ['tree_nut'],
  almond: ['tree_nut'],
  walnut: ['tree_nut'],
  pistachio: ['tree_nut'],
  dairy: ['dairy'],
  milk: ['dairy'],
  lactose: ['dairy'],
  cheese: ['dairy'],
  gluten: ['gluten'],
  wheat: ['gluten'],
  soy: ['soy'],
  soya: ['soy'],
  egg: ['egg'],
  shellfish: ['shellfish'],
  prawn: ['shellfish'],
  shrimp: ['shellfish'],
  crab: ['shellfish'],
};

/** Maps everyday words to dataset labels and rejects allergens the dataset cannot verify. */
export function canonicalAllergens(input: readonly string[]): Allergen[] {
  const out = new Set<Allergen>();
  for (const raw of input) {
    const key = raw.trim().toLowerCase().replace(/[_-]+/g, ' ');
    if (!key || key === 'none') continue;
    const hit = ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/s$/, '')];
    if (!hit) {
      throw new AppError(
        'UNKNOWN_ALLERGEN',
        `The menu data does not label "${raw.slice(0, 40)}". Supported allergens: ${ALLERGENS.join(', ')}.`,
        400,
      );
    }
    hit.forEach((a) => out.add(a));
  }
  return [...out].sort();
}

type SafetyDish = Pick<Dish, 'veg_type' | 'jain_friendly' | 'allergens'>;

function breaksDiet(diet: Diet, dish: SafetyDish): boolean {
  const hasEgg = dish.veg_type === 'egg' || dish.allergens.includes('egg');
  const hasMeat = dish.veg_type === 'nonveg' || dish.allergens.includes('shellfish');
  switch (diet) {
    case 'nonveg':
      return false;
    case 'eggetarian':
      return hasMeat;
    case 'veg':
      return hasMeat || hasEgg;
    case 'jain':
      return hasMeat || hasEgg || !dish.jain_friendly;
  }
}

/** The single rule for whether a user may eat a dish; search, cart, preview and order all call it. */
export function safetyIssues(diet: Diet, avoid: readonly Allergen[], dish: SafetyDish): string[] {
  const issues = dish.allergens.filter((a) => avoid.includes(a)).map((a) => `allergen:${a}`);
  if (breaksDiet(diet, dish)) issues.push(`diet:${diet}`);
  return issues;
}
