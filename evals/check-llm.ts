import { config, llmEnabled } from '../src/config.ts';

const { baseUrl, apiKey, model } = config.llm;
if (!baseUrl || !apiKey) {
  console.log('LLM_API_KEY is empty. Paste your key into .env, save it, and run this again.');
  process.exit(1);
}
const res = await fetch(`${baseUrl}/models`, {
  headers: { Authorization: `Bearer ${apiKey}` },
  signal: AbortSignal.timeout(20_000),
});
if (!res.ok) {
  console.log(`The provider refused the key (HTTP ${res.status}): ${(await res.text()).slice(0, 300)}`);
  process.exit(1);
}
const ids: string[] = ((await res.json()) as any).data.map((m: any) => m.id.replace(/^models\//, ''));
const chat = ids.filter((id) => !/embed|image|tts|audio|live|whisper|guard|imagen|veo|aqa/i.test(id));
console.log(`Key works. Chat models:\n  ${chat.join('\n  ')}`);
const missing = model
  .split(',')
  .map((m) => m.trim())
  .filter((m) => !ids.includes(m));
if (!llmEnabled() || missing.length) {
  console.log(`\nLLM_MODEL "${missing.join(', ')}" is not in the list. Put one of the names above in .env.`);
  process.exit(1);
}

const { openDb } = await import('../src/db.ts');
const { createEvalUser, userForToken } = await import('../src/services/auth.ts');
const { chat: say } = await import('../src/genie/agent.ts');
const db = await openDb({});
const user = (await userForToken(
  db,
  await createEvalUser(db, { diet: 'veg', allergens: ['peanut'], city: 'Mumbai' }),
))!;
let text = '';
let done: any;
await say(db, user, 'something spicy under 300, no peanuts', (e) => {
  if (e.type === 'text') text += e.delta;
  if (e.type === 'tool') console.log(`  tool: ${e.name}`);
  if (e.type === 'done') done = e;
});
await db.close();
console.log(`\n${text}\n\nMode: ${done.mode}, ${done.latency_ms} ms, ${done.usage.input}+${done.usage.output} tokens`);
console.log(
  done.mode === 'llm'
    ? `OK: ${model} is working.`
    : 'The model call failed and the rules planner answered. See the error above.',
);
process.exitCode = done.mode === 'llm' ? 0 : 1;
