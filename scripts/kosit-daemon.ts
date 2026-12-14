// The KoSIT validator daemon without Docker, for development: the pinned validator and configuration
// that services/kosit runs, on http://127.0.0.1:8081 like `docker compose up kosit`. Needs Java 11
// or later.
//
//   pnpm kosit:daemon
import { startKositDaemon } from './kosit-lib.ts';

const daemon = await startKositDaemon(8081);
console.log(`KoSIT is listening on ${daemon.url}. Stop it with Ctrl+C.`);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    daemon.stop();
    process.exit(0);
  });
}
