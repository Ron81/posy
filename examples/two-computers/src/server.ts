// The server as a program: it hands out the page and relays the frames, both on one port.
//
//   node src/server.ts             for this computer only
//   node src/server.ts --network   for the other computers in the home network, too
//   PORT=9000                      another port than 8787
//
// Clients connect to ws://<host>:<port>/<room name>. No accounts: every connection gets a random
// `uid` of its own, and whoever knows a room's name is in it. Nothing is encrypted. An example
// for one's own computers, not a server for strangers.

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type RawData, type WebSocket, WebSocketServer } from "ws";
import { type Connection, onPoseControl, onPoseFrame, onPoseLeave, onRelayEvent } from "./relay.ts";
import { parsePoseClientMessage } from "./wire.ts";

const ROOM = /^[A-Za-z0-9_-]{1,64}$/;
/** The largest message a client sends is a declaration with every extra named. */
const MESSAGE_MAX_BYTES = 256 * 1024;
/** Connections at the same time, over all rooms. */
const CONNECTIONS_MAX = 64;
/** A computer name or an address: a name with a dot can belong to anyone and be made to point here. */
const OWN_HOST = /^([^.]+|[\d.:]+)$/;
/** A ping every so often; a socket that has not answered by the next one is closed. */
const HEARTBEAT_MS = 30_000;

const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };

/** The built page, read once: a request can only name a file that was there at the start. */
function readPage(folder: string): Map<string, { type: string; body: Buffer }> {
  const files = new Map<string, { type: string; body: Buffer }>();
  if (!existsSync(folder)) return files;
  for (const entry of readdirSync(folder, { recursive: true, withFileTypes: true })) {
    const type = TYPES[extname(entry.name)];
    if (!entry.isFile() || !type) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(path.slice(folder.length).replaceAll("\\", "/"), { type, body: readFileSync(path) });
  }
  const index = files.get("/index.html");
  if (index) files.set("/", index);
  return files;
}

export interface RunningServer { port: number; close(): Promise<void>; /** The uid given to the newest connection. */ newest(): string }

export async function start(options: { host: string; port: number; page?: string }): Promise<RunningServer> {
  const files = options.page ? readPage(options.page) : new Map<string, { type: string; body: Buffer }>();
  const http = createServer((request, response) => {
    const file = files.get((request.url ?? "/").split("?")[0]!);
    if (!file || request.method !== "GET") { response.writeHead(file ? 405 : 404).end(); return; }
    response.writeHead(200, { "content-type": file.type, "cache-control": "no-cache", "x-content-type-options": "nosniff" }).end(file.body);
  });
  const server = new WebSocketServer({
    server: http, maxPayload: MESSAGE_MAX_BYTES,
    // A browser names the page a connection comes from: only our own may connect, not any site
    // that is open in another tab. A program sends no origin.
    verifyClient: ({ origin, req }: { origin?: string; req: { headers: { host?: string } } }) => !origin || (OWN_HOST.test(req.headers.host ?? "") && origin === `http://${req.headers.host}`),
  });
  const answered = new WeakSet<WebSocket>();
  let newest = "";
  server.on("connection", (socket, request) => {
    const roomId = (request.url ?? "/").split("?")[0]!.slice(1);
    socket.on("error", () => { /* the close that follows says all */ });
    if (server.clients.size > CONNECTIONS_MAX) { socket.close(1013, "full"); return; }
    if (!ROOM.test(roomId)) { socket.close(1008, "connect to /<room name>: letters, digits, - and _"); return; }
    const conn: Connection = { socket, uid: randomUUID(), roomId };
    newest = conn.uid;
    answered.add(socket);
    socket.on("pong", () => answered.add(socket));
    socket.on("message", (data: RawData, isBinary: boolean) => {
      const bytes = Buffer.isBuffer(data) ? data : Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data);
      if (isBinary) { onPoseFrame(conn, bytes); return; }
      const message = parsePoseClientMessage(bytes.toString("utf8"));
      if (message) onPoseControl(conn, message); // one this relay does not know is ignored (2.7)
    });
    socket.on("close", () => onPoseLeave(conn));
  });
  const heartbeat = setInterval(() => {
    for (const socket of server.clients) {
      if (!answered.has(socket)) { socket.terminate(); continue; }
      answered.delete(socket); socket.ping();
    }
  }, HEARTBEAT_MS);
  await new Promise<void>((resolve, reject) => {
    http.once("error", reject); server.on("error", () => { /* told by http */ });
    http.listen(options.port, options.host, resolve);
  });
  return {
    port: (http.address() as AddressInfo).port,
    newest: () => newest,
    close: () => new Promise((resolve) => {
      clearInterval(heartbeat);
      for (const socket of server.clients) socket.terminate();
      server.close(() => http.close(() => resolve()));
      http.closeAllConnections();
    }),
  };
}

/** The addresses this computer has in its networks. */
const addresses = (): string[] => Object.values(networkInterfaces()).flatMap((list) => list ?? []).filter((a) => a.family === "IPv4" && !a.internal).map((a) => a.address);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const network = process.argv.includes("--network"), port = Number(process.env.PORT ?? 8787);
  const page = fileURLToPath(new URL("../dist", import.meta.url));
  onRelayEvent((e) => console.log(e.event, e.roomId, e.uid.slice(0, 8), JSON.stringify(e.detail)));
  try {
    const running = await start({ host: network ? "0.0.0.0" : "127.0.0.1", port, page });
    console.log(`\n  On this computer:      http://localhost:${running.port}/`);
    if (network) for (const address of addresses()) console.log(`  On the other computer: http://${address}:${running.port}/`);
    else console.log("  For a second computer: npm run start:network");
    console.log("");
  } catch (error) {
    console.error((error as NodeJS.ErrnoException).code === "EADDRINUSE" ? `Port ${port} is in use. Set PORT to another one.` : error);
    process.exit(1);
  }
}
