'use strict';

// homey-api 3 talks to Homey through socket.io-client 2 / engine.io-client 3.
// That client picks a global `WebSocket` when one exists, and Node 22 (Homey
// 13) has one (undici). Closing a socket that failed while connecting then
// fires error -> close -> close() -> error ... until "Maximum call stack size
// exceeded" kills the app (crash report 2026-12-12). engine.io-client reads
// the global once, when its websocket transport loads, so load it with the
// global hidden: it falls back to its own `ws` package, which it was built for.
// Must run before anything requires homey-api's socket client.

const { createRequire } = require('module');

const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket');
try {
  if (descriptor) delete globalThis.WebSocket;
  const fromHomeyApi = createRequire(require.resolve('homey-api/package.json'));
  const fromSocketIo = createRequire(fromHomeyApi.resolve('socket.io-client/package.json'));
  fromSocketIo('engine.io-client/lib/transports/websocket');
} finally {
  if (descriptor) Object.defineProperty(globalThis, 'WebSocket', descriptor);
}
