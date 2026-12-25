try {
  process.loadEnvFile();
} catch {}
const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3000),
  databaseUrl: env.DATABASE_URL || null,
  pgPoolMax: Number(env.PG_POOL_MAX ?? 10),
  pgliteDir: env.PGLITE_DIR ?? (env.VERCEL ? '/tmp/twiggy' : '.data/pg'),
  simSpeed: Number(env.SIM_SPEED ?? 10),
  confirmTtlSeconds: Number(env.CONFIRM_TTL_SECONDS ?? 600),
  enforceOpenHours: env.ENFORCE_OPEN_HOURS === 'true',
  secureCookies: env.NODE_ENV === 'production',
  authRateLimit: Number(env.AUTH_RATE_LIMIT ?? 20),
  highValueLimit: 2000,
  llm: {
    baseUrl: (env.LLM_BASE_URL ?? '').replace(/\/$/, ''),
    apiKey: env.LLM_API_KEY ?? '',
    model: env.LLM_MODEL ?? '',
    priceIn: Number(env.LLM_PRICE_IN ?? 0),
    priceOut: Number(env.LLM_PRICE_OUT ?? 0),
  },
};

export const llmEnabled = () => Boolean(config.llm.baseUrl && config.llm.apiKey && config.llm.model);
