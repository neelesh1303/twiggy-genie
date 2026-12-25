import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import type { Dish, Restaurant } from '../src/core/types.ts';
import { createApp } from '../src/http/app.ts';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url), 'utf8'));
export const restaurants: Restaurant[] = load('restaurants');
export const dishes: Dish[] = load('dishes');
export const restaurantOf = (d: Dish) => restaurants.find((r) => r.id === d.restaurant_id)!;

/** Starts the real HTTP app on a random port with in-memory Postgres. */
export async function boot() {
  config.authRateLimit = 1000;
  Object.assign(config.llm, { baseUrl: '', apiKey: '', model: '' });
  const db = await openDb({});
  const server = createApp(db).listen(0);
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const http = async (method: string, path: string, token?: string | null, body?: unknown) => {
    const res = await fetch(url + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as any, headers: res.headers };
  };
  const token = async (profile: object) => (await http('POST', '/api/eval/token', null, profile)).body.token as string;
  const mcp = async (tok: string) => {
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${tok}` } },
      }),
    );
    await client.listTools();
    return {
      client,
      call: async (name: string, args: Record<string, unknown> = {}) => {
        const r = await client.callTool({ name, arguments: args });
        if (!r.isError) return { ok: true, data: r.structuredContent as any };
        let error: any;
        try {
          error = JSON.parse((r.content as any)[0].text).error;
        } catch {}
        return { ok: false, data: null, code: error?.code as string | undefined, error };
      },
    };
  };
  const say = async (tok: string, message: string) => {
    const res = await fetch(`${url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
      body: JSON.stringify({ message }),
    });
    const events = (await res.text())
      .split('\n\n')
      .filter(Boolean)
      .map((e) => JSON.parse(e.slice(6)));
    return {
      events,
      text: events
        .filter((e) => e.type === 'text')
        .map((e) => e.delta)
        .join(''),
      order: events.find((e) => e.type === 'order')?.order,
      tools: events.filter((e) => e.type === 'tool').map((e) => e.name),
    };
  };
  const close = async () => {
    server.closeAllConnections();
    server.close();
    await db.close();
  };
  return { db, url, http, token, mcp, say, close };
}
