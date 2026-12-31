import { initializePackagedWorkspace } from '../../server/defaultWorkspace.js';
import { startServer } from '../../server/index.js';

async function boot() {
  // Same profile initialization and backend entry point as the portable desktop.
  // Do not import Electron or claim that this simulates its launcher/packager.
  initializePackagedWorkspace(process.argv[2]);
  const server = await startServer({ port: 0 });
  process.once('disconnect', () => {
    void server.close();
  });
  process.send!({ port: server.port });
}

void boot().catch(error => {
  process.send?.({ error: String(error) });
  process.exitCode = 1;
  process.disconnect?.();
});
