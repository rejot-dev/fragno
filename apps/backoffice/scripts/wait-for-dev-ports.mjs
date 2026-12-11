// `turbo watch dev` restarts the dev server on every change (Vite's HMR is off). It starts the new
// server as soon as it stops the old one, while the old Workerd may still hold the inspector port,
// so the new server failed with EADDRINUSE. This waits until both ports are free again.
import { createServer } from "node:net";

import { backofficeDevServerPort, backofficeInspectorPort } from "@fragno-private/dev-server-port";

const TIMEOUT_MS = 15_000;
const RETRY_MS = 200;

function isFree(port) {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => {
      resolve(false);
    });
    server.listen(port, "127.0.0.1", () => {
      server.close(() => {
        resolve(true);
      });
    });
  });
}

const ports = [backofficeDevServerPort(process.cwd()), backofficeInspectorPort(process.cwd())];
const deadline = Date.now() + TIMEOUT_MS;
for (const port of ports) {
  while (!(await isFree(port))) {
    if (Date.now() > deadline) {
      // Starting anyway lets Vite report which port is taken.
      console.warn(`Port ${port} is still in use after ${TIMEOUT_MS / 1000}s.`);
      break;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, RETRY_MS);
    });
  }
}
