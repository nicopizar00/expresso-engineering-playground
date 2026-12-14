import { createHash } from "node:crypto";

export function redactSessionIds(message: string): string {
  return message.replace(/session=([^\s,;&]+)/g, (_match, id: string) => {
    const hash = createHash("sha256").update(id).digest("hex").slice(0, 8);
    return `session=${hash}`;
  });
}
