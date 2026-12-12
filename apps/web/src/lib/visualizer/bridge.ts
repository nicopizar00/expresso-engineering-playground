/**
 * Messages between the Web App and the embedded scene (same origin, through
 * the /viz proxy).
 *
 * - SELECTION_MESSAGE, page to scene: the current catalog selection, state
 *   that is replayed on every ready.
 * - PING_MESSAGE, page to scene: asked while the embed is loading; the scene
 *   answers with READY_MESSAGE.
 * - READY_MESSAGE, scene to page: the scene's renderer started. The scene
 *   also posts it once at boot, which a page that has not hydrated yet
 *   misses; the ping covers that.
 */
// scene.js spells these names itself; bridge.test.ts checks that they match.
export const SELECTION_MESSAGE = "expresso:visualizer-selection";
export const PING_MESSAGE = "expresso:visualizer-ping";
export const READY_MESSAGE = "expresso:visualizer-ready";

/** True when `event` is the scene's ready answer from the current iframe. */
export function isReadyMessage(
  event: Pick<MessageEvent, "origin" | "source" | "data">,
  frame: MessageEventSource | null | undefined,
  origin: string,
): boolean {
  return (
    Boolean(frame) &&
    event.origin === origin &&
    event.source === frame &&
    event.data?.type === READY_MESSAGE
  );
}
