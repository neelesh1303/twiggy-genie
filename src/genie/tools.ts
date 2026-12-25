import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Db } from '../db.ts';
import type { Allergen, User } from '../core/types.ts';
import { buildMcpServer } from '../mcp/server.ts';

export type Emit = (event: Record<string, unknown> & { type: string }) => void;
export interface ToolResult {
  ok: boolean;
  data: any;
  code?: string;
  message?: string;
}

export interface Pending {
  confirmation_id: string;
  total: number;
}
export interface Option {
  dish_id: string;
  name: string;
  price: number;
  restaurant: string;
  restaurant_id: string;
  eta_minutes: number;
}
export interface State {
  history: { role: 'user' | 'assistant'; content: string }[];
  avoid: Allergen[];
  unverifiable: string[];
  maxTotal: number | null;
  pending: Pending | null;
  options: Option[];
  tables: any[];
  asked: string | null;
  quantity: number | null;
}
export const newState = (): State => ({
  history: [],
  avoid: [],
  unverifiable: [],
  maxTotal: null,
  pending: null,
  options: [],
  tables: [],
  asked: null,
  quantity: null,
});

const LIMITED = new Set(['search_restaurants', 'get_menu', 'add_to_cart', 'plan_group_meal', 'add_group_meal']);
const MUTATES = new Set(['add_to_cart', 'add_group_meal', 'update_cart_item', 'clear_cart']);

/** Calls the MCP tools and applies the user's limits in code, so a model cannot skip them. */
export class ToolHost {
  calls = 0;
  mutated = false;
  placedOrder: any = null;
  secondAsk: { total: number; reasons: string[] } | null = null;
  private client = new Client({ name: 'genie', version: '1.0.0' });
  private state: State;
  private emit: Emit;
  private approved: string | null;

  constructor(state: State, emit: Emit, userAgreed: boolean) {
    this.state = state;
    this.emit = emit;
    this.approved = userAgreed ? (state.pending?.confirmation_id ?? null) : null;
  }

  async connect(db: Db, user: User) {
    const [a, b] = InMemoryTransport.createLinkedPair();
    await buildMcpServer(db, user).connect(b);
    await this.client.connect(a);
  }
  close() {
    return this.client.close();
  }
  async list() {
    return (await this.client.listTools()).tools;
  }

  async call(name: string, args: Record<string, any> = {}): Promise<ToolResult> {
    const a = { ...args };
    if (LIMITED.has(name) && this.state.avoid.length) {
      a.avoid_allergens = [
        ...new Set([...(Array.isArray(a.avoid_allergens) ? a.avoid_allergens : []), ...this.state.avoid]),
      ];
    }
    if (name === 'plan_group_meal' && this.state.maxTotal !== null)
      a.max_total = Math.min(a.max_total ?? Infinity, this.state.maxTotal);
    if (name === 'preview_order' && this.state.maxTotal !== null)
      a.max_total = Math.min(a.max_total ?? Infinity, this.state.maxTotal);
    if (name === 'place_order') {
      if (!this.approved) {
        return this.report(
          name,
          {},
          {
            ok: false,
            data: null,
            code: 'NEEDS_USER_YES',
            message: 'Blocked: the user has not said yes to a preview. Show the preview and wait.',
          },
        );
      }
      a.confirmation_id = this.approved;
      this.approved = null;
    }

    const id = ++this.calls;
    this.emit({ type: 'tool', id, name, args: a });
    const raw = await this.client.callTool({ name, arguments: a });
    const result = readResult(raw);
    const { data } = result;

    if (result.ok && MUTATES.has(name)) {
      this.mutated = true;
      this.approved = null;
      this.state.pending = null;
      this.emit({ type: 'cart', cart: data });
    }
    if (result.ok && name === 'plan_group_meal') {
      this.state.tables = data.plans;
      this.state.options = [];
    }
    if (result.ok && name === 'preview_order') {
      this.state.pending = { confirmation_id: data.confirmation_id, total: data.cart.total };
    }
    if (name === 'place_order') {
      this.state.pending = null;
      if (result.ok) this.placedOrder = data;
      else if (result.code === 'SECOND_CONFIRMATION_REQUIRED') {
        this.state.pending = { confirmation_id: data.confirmation_id, total: data.total };
        this.secondAsk = { total: data.total, reasons: data.reasons };
      }
    }
    return this.report(name, a, result, id);
  }

  private report(name: string, _args: object, r: ToolResult, id = ++this.calls): ToolResult {
    this.emit({
      type: 'tool_result',
      id,
      name,
      ok: r.ok,
      summary: r.ok ? summarise(name, r.data) : `${r.code}: ${r.message}`,
    });
    return r;
  }
}

function readResult(raw: Awaited<ReturnType<Client['callTool']>>): ToolResult {
  if (!raw.isError) return { ok: true, data: raw.structuredContent };
  const text = (raw.content as { text?: string }[])?.[0]?.text ?? 'Tool failed';
  try {
    const { error } = JSON.parse(text);
    return { ok: false, data: error, code: error.code, message: error.message };
  } catch {
    return { ok: false, data: null, code: 'INVALID_ARGUMENTS', message: text };
  }
}

function summarise(name: string, d: any): string {
  const hidden = d.excluded_for_safety?.count ? `, ${d.excluded_for_safety.count} unsafe dishes hidden` : '';
  switch (name) {
    case 'search_restaurants':
      return `${d.total_restaurants} restaurants in ${d.city}${hidden}`;
    case 'get_menu':
      return `${d.dishes.length} dishes at ${d.restaurant.name}${hidden}`;
    case 'plan_group_meal':
      return `${d.works_for_everyone} of ${d.checked} restaurants work for everyone`;
    case 'preview_order':
      return `₹${d.cart.total}, confirmation issued`;
    case 'place_order':
    case 'track_order':
    case 'cancel_order':
      return `${d.status}, ₹${d.total}`;
    case 'get_past_orders':
      return `${d.orders.length} past orders`;
    default:
      return `${d.items?.length ?? 0} dish${d.items?.length === 1 ? '' : 'es'} in cart, ₹${d.total ?? 0}`;
  }
}
