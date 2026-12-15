// Unit tests never reach a live site (ENGINEERING_STANDARDS: tests never call government sites).
// Any connection to a host other than this machine fails the test that tried it.
import { Socket } from 'node:net';

const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);
const connect = Socket.prototype.connect as (this: Socket, ...args: unknown[]) => Socket;

Socket.prototype.connect = function guardedConnect(this: Socket, ...args: unknown[]) {
  const [first, second] = args;
  let host: string | undefined;
  if (first && typeof first === 'object') {
    if ((first as { path?: string }).path) return connect.apply(this, args);
    host = (first as { host?: string }).host ?? 'localhost';
  } else if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    host = typeof second === 'string' ? second : 'localhost';
  } else {
    return connect.apply(this, args); // a unix socket path
  }
  if (!LOCAL.has(host.toLowerCase())) {
    throw new Error(`Network is blocked in unit tests: refused a connection to ${host}`);
  }
  return connect.apply(this, args);
} as typeof Socket.prototype.connect;
