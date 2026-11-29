/**
 * Reveals a target once it exists: looks now, then once per frame, and
 * stops after `maxFrames` frames. Used when a section switch has to render
 * an element before it can be scrolled into view.
 */
export function revealWhenReady<T>(
  find: () => T | null,
  reveal: (target: T) => void,
  nextFrame: (cb: () => void) => void,
  maxFrames = 30,
): void {
  const attempt = (framesLeft: number) => {
    const target = find();
    if (target !== null) {
      reveal(target);
      return;
    }
    if (framesLeft > 0) nextFrame(() => attempt(framesLeft - 1));
  };
  attempt(maxFrames);
}
