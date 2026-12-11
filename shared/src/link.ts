/** The server sends something (at least a heartbeat) this often on every WebSocket */
export const HEARTBEAT_MS = 5000;

/**
 * Silence on an OPEN socket after which the link is treated as dead (Play/Stop refused, the
 * socket reopened): 2.5 heartbeats, so a short Wi-Fi hiccup that loses up to two heartbeats
 * does not refuse Play in the middle of a show.
 */
export const LINK_SILENCE_MS = HEARTBEAT_MS * 2.5;

/**
 * Can a Play/Stop be sent now? Never on a socket that is not OPEN (closed, connecting); on an
 * open one, only if the server was heard within LINK_SILENCE_MS.
 */
export function linkUsableForCommand(socketOpen: boolean, lastMessageAt: number, now: number): boolean {
  return socketOpen && now - lastMessageAt <= LINK_SILENCE_MS;
}
