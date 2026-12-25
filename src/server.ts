import { config, llmEnabled } from './config.ts';
import { openDb } from './db.ts';
import { createApp } from './http/app.ts';

const db = await openDb({ url: config.databaseUrl, dir: config.pgliteDir });
const server = createApp(db).listen(config.port, () => {
  console.log(
    `Twiggy on http://localhost:${config.port}  (MCP: /mcp, agent: ${llmEnabled() ? config.llm.model : 'rules planner'})`,
  );
});

const stop = () => {
  server.close(() => {
    void db.close().then(() => process.exit(0));
  });
  server.closeAllConnections();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
