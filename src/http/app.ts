import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { config, llmEnabled } from '../config.ts';
import type { Db } from '../db.ts';
import { AppError } from '../core/errors.ts';
import { CITIES } from '../core/geo.ts';
import type { User } from '../core/types.ts';
import { chat, chatHistory, resetChat } from '../genie/agent.ts';
import { buildMcpServer } from '../mcp/server.ts';
import * as auth from '../services/auth.ts';
import * as cart from '../services/cart.ts';
import * as catalog from '../services/catalog.ts';
import * as group from '../services/group.ts';
import * as orders from '../services/orders.ts';
import { suggestions } from '../services/suggest.ts';

const COOKIE = 'twiggy_session';
const cookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: config.secureCookies, path: '/' };

const bearer = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? null;
const cookie = (req: Request) =>
  (req.headers.cookie ?? '')
    .split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1) ?? null;
const me = (res: Response) => res.locals.user as User;

const num = z.coerce.number();
const flag = z.enum(['true', 'false']).transform((v) => v === 'true');
const dishFilterQuery = {
  query: z.string().max(100).optional(),
  veg_only: flag.optional(),
  max_price: num.positive().optional(),
  min_spice: num.optional(),
  max_spice: num.optional(),
  avoid_allergens: z
    .string()
    .transform((s) => s.split(',').filter(Boolean))
    .optional(),
};
const searchQuery = z.object({
  ...dishFilterQuery,
  cuisine: z.string().max(40).optional(),
  min_rating: num.optional(),
  max_eta_minutes: num.positive().optional(),
  include_closed: flag.optional(),
  sort: z.enum(['rating', 'price', 'eta']).optional(),
  limit: num.int().min(1).max(50).optional(),
});
const quantity = z.number().int().min(1).max(50).default(1);

function sse(res: Response) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  return (event: object) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
}

export function createApp(db: Db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '100kb' }));

  const requireUser = async (req: Request, res: Response, next: NextFunction) => {
    const token = bearer(req) ?? cookie(req);
    const user = token && (await auth.userForToken(db, token));
    if (!user) throw new AppError('UNAUTHENTICATED', 'Sign in first.', 401);
    res.locals.user = user;
    next();
  };
  const limit = (perMinute: number) =>
    rateLimit({
      windowMs: 60_000,
      limit: perMinute,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: { code: 'RATE_LIMITED', message: 'Too many requests. Try again in a minute.' } },
    });

  app.get('/health', (_req, res) => {
    res.json({ ok: true, agent: llmEnabled() ? 'llm' : 'rules' });
  });

  const authLimit = limit(config.authRateLimit);
  const startSession = async (res: Response, user: User) => {
    const token = await auth.issueToken(db, user.id, 'session');
    res.cookie(COOKIE, token, { ...cookieOpts, maxAge: 14 * 86400_000 }).json({ user });
  };
  app.post('/api/auth/signup', authLimit, async (req, res) =>
    startSession(res, await auth.signup(db, auth.signupSchema.parse(req.body))),
  );
  app.post('/api/auth/login', authLimit, async (req, res) => {
    const { email, password } = auth.loginSchema.parse(req.body);
    await startSession(res, await auth.login(db, email, password));
  });
  app.post('/api/auth/logout', async (req, res) => {
    const token = cookie(req);
    if (token) await auth.revokeToken(db, token);
    res.clearCookie(COOKIE, cookieOpts).json({ ok: true });
  });
  app.post('/api/eval/token', limit(300), async (req, res) => {
    res.json({ token: await auth.createEvalUser(db, auth.evalProfileSchema.parse(req.body ?? {})) });
  });
  app.get('/api/me', requireUser, (_req, res) => {
    res.json({ user: me(res) });
  });
  app.patch('/api/me', requireUser, async (req, res) => {
    res.json({ user: await auth.updateProfile(db, me(res), auth.profileSchema.partial().parse(req.body)) });
  });
  app.post('/api/mcp-token', requireUser, async (_req, res) => {
    res.json({ token: await auth.rotateMcpToken(db, me(res).id) });
  });

  app.get('/api/restaurants', requireUser, async (req, res) => {
    res.json(await catalog.searchRestaurants(db, me(res), searchQuery.parse(req.query)));
  });
  app.get('/api/restaurants/:id/menu', requireUser, async (req, res) => {
    res.json(await catalog.getMenu(db, me(res), String(req.params.id), z.object(dishFilterQuery).parse(req.query)));
  });
  app.get('/api/cart', requireUser, async (_req, res) => {
    res.json(await cart.viewCart(db, me(res)));
  });
  app.post('/api/cart/items', requireUser, async (req, res) => {
    const b = z
      .object({
        dish_id: z.string(),
        quantity,
        replace_cart: z.boolean().optional(),
        avoid_allergens: z.array(z.string()).optional(),
      })
      .parse(req.body);
    res.json(await cart.addToCart(db, me(res), b.dish_id, b.quantity, b));
  });
  app.put('/api/cart/items/:dishId', requireUser, async (req, res) => {
    const b = z.object({ quantity: z.number().int().min(0).max(50) }).parse(req.body);
    res.json(await cart.setQuantity(db, me(res), String(req.params.dishId), b.quantity));
  });
  app.delete('/api/cart', requireUser, async (_req, res) => {
    res.json(await cart.clearCart(db, me(res)));
  });
  app.post('/api/orders/preview', requireUser, async (req, res) => {
    res.json(
      await orders.previewOrder(
        db,
        me(res),
        z.object({ max_total: z.number().positive().optional() }).parse(req.body ?? {}),
      ),
    );
  });
  app.post('/api/orders', requireUser, async (req, res) => {
    const r = await orders.placeOrder(
      db,
      me(res),
      z.object({ confirmation_id: z.string() }).parse(req.body).confirmation_id,
    );
    res
      .status(r.placed ? 201 : 409)
      .json(
        r.placed
          ? r.order
          : { error: { code: 'SECOND_CONFIRMATION_REQUIRED', message: 'Ask the user to confirm once more.', ...r } },
      );
  });
  app.get('/api/orders', requireUser, async (_req, res) => {
    res.json(await orders.pastOrders(db, me(res)));
  });
  app.get('/api/orders/:id', requireUser, async (req, res) => {
    res.json(await orders.trackOrder(db, me(res), String(req.params.id)));
  });
  app.post('/api/orders/:id/cancel', requireUser, async (req, res) => {
    res.json(await orders.cancelOrder(db, me(res), String(req.params.id)));
  });
  app.get('/api/orders/:id/stream', requireUser, async (req, res) => {
    const user = me(res);
    const id = String(req.params.id);
    let order = await orders.trackOrder(db, user, id);
    const send = sse(res);
    send(order);
    let last = `${order.status}:${order.eta_minutes}`;
    while (!res.destroyed && order.status !== 'DELIVERED' && order.status !== 'CANCELLED') {
      await new Promise((r) => setTimeout(r, 1000));
      order = await orders.trackOrder(db, user, id);
      const now = `${order.status}:${order.eta_minutes}`;
      if (now !== last) send(order);
      last = now;
    }
    res.end();
  });

  app.post('/api/group', requireUser, async (_req, res) => {
    res.json({ code: await group.createGroupLink(db, me(res)) });
  });
  app.get('/api/group/:code', async (req, res) => {
    res.json(await group.viewGroup(db, String(req.params.code)));
  });
  app.post('/api/group/:code/items', limit(30), async (req, res) => {
    const b = z
      .object({
        name: z.string().trim().min(1).max(30),
        dish_id: z.string(),
        quantity: z.number().int().min(1).max(10).default(1),
      })
      .parse(req.body);
    res.json(await group.addToGroup(db, String(req.params.code), b.name, b.dish_id, b.quantity));
  });

  app.get('/api/suggestions', requireUser, async (_req, res) => {
    res.json(await suggestions(me(res), CITIES[me(res).city]));
  });
  app.post('/api/chat', limit(300), requireUser, async (req, res) => {
    const { message } = z.object({ message: z.string().trim().min(1).max(1000) }).parse(req.body);
    const send = sse(res);
    try {
      await chat(db, me(res), message, send);
    } catch (e) {
      const known = e instanceof AppError;
      if (!known) console.error('chat failed', e);
      send({
        type: 'error',
        message: known ? e.message : 'Something went wrong. Your cart is safe, please try again.',
      });
    }
    res.end();
  });
  app.get('/api/chat', requireUser, async (_req, res) => {
    res.json({ history: await chatHistory(db, me(res)) });
  });
  app.post('/api/chat/reset', requireUser, async (_req, res) => {
    await resetChat(db, me(res));
    res.json({ ok: true });
  });

  app.use('/mcp', (req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
      'Access-Control-Allow-Headers':
        'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
    });
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });
  app.all('/mcp', async (req, res) => {
    const token = bearer(req);
    const user = token && (await auth.userForToken(db, token));
    const rpcError = (status: number, message: string) =>
      res.status(status).json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null });
    if (!user) {
      res.set('WWW-Authenticate', 'Bearer realm="twiggy"');
      rpcError(401, 'Missing or invalid bearer token');
      return;
    }
    if (req.method !== 'POST') {
      res.set('Allow', 'POST');
      rpcError(405, 'This server is stateless; use POST');
      return;
    }
    const server = buildMcpServer(db, user);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  const publicDir = fileURLToPath(new URL('../../public', import.meta.url));
  app.use(express.static(publicDir));
  app.get('/g/:code', (_req, res) => {
    res.sendFile('group.html', { root: publicDir });
  });

  app.use((_req, _res, next) => next(new AppError('NOT_FOUND', 'Not found.', 404)));
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (err instanceof AppError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.details } });
    } else if (err instanceof z.ZodError) {
      const i = err.issues[0];
      res
        .status(400)
        .json({ error: { code: 'INVALID_INPUT', message: `${i.path.join('.') || 'body'}: ${i.message}` } });
    } else if (err?.status >= 400 && err.status < 500) {
      res.status(err.status).json({ error: { code: 'BAD_REQUEST', message: 'Malformed request.' } });
    } else {
      console.error(err);
      res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong.' } });
    }
  });
  return app;
}
