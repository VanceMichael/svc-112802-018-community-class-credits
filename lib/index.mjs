import { Store } from './domain/store.mjs';
import { createApp } from './server/app.mjs';
import { createService } from './server/service.mjs';

export { Store } from './domain/store.mjs';
export * from './domain/schedule.mjs';
export * from './domain/staffing.mjs';
export * from './domain/completion.mjs';
export * from './domain/views.mjs';
export { createService } from './server/service.mjs';
export { createApp } from './server/app.mjs';

export async function startServer({ port = Number(process.env.PORT ?? 3000), host = '0.0.0.0' } = {}) {
  const store = await Store.fromFixtures();
  const app = createApp(createService(store));
  return new Promise((resolve) => {
    const server = app.listen(port, host, () => resolve({ server, store, port: server.address().port }));
  });
}

// 直接执行时启动 HTTP 服务；被 import 时不自动监听。
if (import.meta.url === `file://${process.argv[1]}`) {
  const { server, port } = await startServer();
  console.log(`公益国画课排班服务已启动：http://localhost:${port}`);
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
