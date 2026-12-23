import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { MAX_MESSAGE_BYTES, type Relay } from "./relay";
import { normalizeRoute, reportEvent } from "./errors";
import { socketText } from "./socketText";

const ROOM_PATH = /^\/rooms\/([a-f0-9]{48})$/;

export interface AttachOptions {
  /** Browser origin allowed to connect; null accepts any, for local fixtures. */
  allowedOrigin: string | null;
  /** False refuses sockets, which lets a test fixture simulate a stopped relay. */
  accepting: () => boolean;
}

function refuse(
  socket: Duplex,
  statusCode: number,
  statusText: string,
  route: string,
  reason: string
) {
  reportEvent(
    "ws_upgrade_refused",
    { surface: "relay_ws", route, status: statusCode, reason },
    "warn"
  );
  socket.end(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\n\r\n`);
}

/** Routes WebSocket upgrades on `server` into the current relay. */
export function attachRelay(server: Server, current: () => Relay, options: AttachOptions) {
  const sockets = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_MESSAGE_BYTES,
    perMessageDeflate: false,
  });
  server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const [path, query] = (request.url ?? "/").split("?");
    const roomId = ROOM_PATH.exec(path)?.[1];
    if (!roomId) return refuse(socket, 404, "Not Found", normalizeRoute(path), "invalid_room_path");
    const relay = current();
    if (options.allowedOrigin && request.headers.origin !== options.allowedOrigin)
      return refuse(socket, 403, "Forbidden", "/rooms/:room", "origin_not_allowed");
    if (!options.accepting() || !relay.hasRoomFor(roomId))
      return refuse(socket, 503, "Service Unavailable", "/rooms/:room", "relay_unavailable");
    sockets.handleUpgrade(request, socket, head, (client) => {
      const fresh = new URLSearchParams(query).get("fresh") === "1";
      const connection = relay.join(roomId, client, fresh);
      client.on("message", (data, isBinary) => {
        if (!isBinary) connection.receive(socketText(data));
      });
      client.on("pong", connection.pong);
      client.on("close", connection.leave);
      client.on("error", (error) => {
        reportEvent(
          "ws_socket_error",
          { surface: "relay_ws", error: error.name || "Error" },
          "warn"
        );
        client.terminate();
      });
    });
  });
  return sockets;
}
