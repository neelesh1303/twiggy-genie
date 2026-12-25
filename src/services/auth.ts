import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { Queryable } from '../db.ts';
import { AppError } from '../core/errors.ts';
import { canonicalCity, CITIES, distanceKm } from '../core/geo.ts';
import { canonicalAllergens } from '../core/safety.ts';
import { DIETS, type User } from '../core/types.ts';

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const USER_COLS = 'id, email, name, city, address, lat, lng, diet, allergens, budget';

const diet = z
  .string()
  .transform((s) =>
    s
      .trim()
      .toLowerCase()
      .replace(/[\s_-]/g, ''),
  )
  .transform((s) => (s === 'vegetarian' ? 'veg' : s === 'nonvegetarian' ? 'nonveg' : s))
  .pipe(z.enum(DIETS));
const budget = z.number().positive().max(100000).transform(Math.round).nullable();

export const profileSchema = z.object({
  name: z.string().trim().min(1).max(60),
  city: z.string().max(40),
  address: z.string().trim().min(5).max(200),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  diet,
  allergens: z.array(z.string().max(40)).max(20).default([]),
  budget: budget.optional(),
});
export const signupSchema = profileSchema.extend({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(8).max(200),
});
export const loginSchema = z.object({ email: z.string().trim().toLowerCase(), password: z.string().max(200) });
export const evalProfileSchema = z.object({
  diet: diet.default('nonveg'),
  allergens: z.array(z.string().max(40)).max(20).nullish(),
  city: z.string().max(40).nullish(),
  budget: budget.optional(),
});

function locate(cityInput: string, lat?: number, lng?: number) {
  const city = canonicalCity(cityInput);
  if (!city) throw new AppError('UNKNOWN_CITY', `Twiggy delivers in ${Object.keys(CITIES).join(', ')}.`);
  if (lat === undefined || lng === undefined) return { city, ...CITIES[city] };
  if (distanceKm({ lat, lng }, CITIES[city]) > 40)
    throw new AppError('LOCATION_MISMATCH', `That location is not in ${city}.`);
  return { city, lat, lng };
}

async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scryptAsync(pw, salt, 64)).toString('hex')}`;
}
async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await scryptAsync(pw, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

async function insertUser(q: Queryable, u: Omit<User, 'id'>, passwordHash: string | null): Promise<User> {
  const rows = await q.query<User>(
    `INSERT INTO users (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (email) DO NOTHING RETURNING ${USER_COLS}`,
    [randomUUID(), u.email, passwordHash, u.name, u.city, u.address, u.lat, u.lng, u.diet, u.allergens, u.budget],
  );
  if (!rows[0]) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.', 409);
  return rows[0];
}

export async function signup(q: Queryable, input: z.infer<typeof signupSchema>): Promise<User> {
  const { email, password, name, address, diet: d, allergens, budget: b } = input;
  return insertUser(
    q,
    {
      email,
      name,
      address,
      diet: d,
      budget: b ?? null,
      allergens: canonicalAllergens(allergens),
      ...locate(input.city, input.lat, input.lng),
    },
    await hashPassword(password),
  );
}

const DUMMY = `${'00'.repeat(16)}:${'00'.repeat(64)}`;

/** Hashes even for unknown emails so response time does not reveal which accounts exist. */
export async function login(q: Queryable, email: string, password: string): Promise<User> {
  const [row] = await q.query(`SELECT password_hash FROM users WHERE email = $1`, [email]);
  const ok = await verifyPassword(password, row?.password_hash ?? DUMMY);
  if (!row || !ok) throw new AppError('BAD_CREDENTIALS', 'Wrong email or password.', 401);
  return (await q.query<User>(`SELECT ${USER_COLS} FROM users WHERE email = $1`, [email]))[0];
}

export async function updateProfile(
  q: Queryable,
  user: User,
  patch: Partial<z.infer<typeof profileSchema>>,
): Promise<User> {
  const moved = patch.city !== undefined || patch.lat !== undefined;
  const place = moved ? locate(patch.city ?? user.city, patch.lat, patch.lng) : user;
  const [row] = await q.query<User>(
    `UPDATE users SET name=$2, city=$3, address=$4, lat=$5, lng=$6, diet=$7, allergens=$8, budget=$9
     WHERE id=$1 RETURNING ${USER_COLS}`,
    [
      user.id,
      patch.name ?? user.name,
      place.city,
      patch.address ?? user.address,
      place.lat,
      place.lng,
      patch.diet ?? user.diet,
      patch.allergens ? canonicalAllergens(patch.allergens) : user.allergens,
      patch.budget === undefined ? user.budget : patch.budget,
    ],
  );
  return row;
}

const TTL_DAYS = { session: 14, mcp: 90, eval: 2 } as const;

export async function issueToken(q: Queryable, userId: string, kind: keyof typeof TTL_DAYS): Promise<string> {
  const token = `twg_${kind}_${randomBytes(32).toString('base64url')}`;
  await q.query(`INSERT INTO tokens VALUES ($1,$2,$3, now() + make_interval(days => $4))`, [
    sha256(token),
    userId,
    kind,
    TTL_DAYS[kind],
  ]);
  return token;
}
export async function userForToken(q: Queryable, token: string): Promise<User | null> {
  const [u] = await q.query<User>(
    `SELECT ${USER_COLS} FROM users WHERE id = (SELECT user_id FROM tokens WHERE hash=$1 AND expires_at > now())`,
    [sha256(token)],
  );
  return u ?? null;
}
export const revokeToken = (q: Queryable, token: string) =>
  q.query('DELETE FROM tokens WHERE hash=$1', [sha256(token)]);

export async function rotateMcpToken(q: Queryable, userId: string): Promise<string> {
  await q.query(`DELETE FROM tokens WHERE user_id=$1 AND kind='mcp'`, [userId]);
  return issueToken(q, userId, 'mcp');
}

export async function createEvalUser(q: Queryable, p: z.infer<typeof evalProfileSchema>): Promise<string> {
  const place = locate(p.city || 'Bengaluru');
  const user = await insertUser(
    q,
    {
      email: null,
      name: 'Eval User',
      address: `Test address, ${place.city}`,
      diet: p.diet,
      allergens: canonicalAllergens(p.allergens ?? []),
      budget: p.budget ?? null,
      ...place,
    },
    null,
  );
  return issueToken(q, user.id, 'eval');
}
