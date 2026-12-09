// Writes a file of a made-up shoot.
import { join } from 'node:path';

/** Writes JSON, or a picture as it is. */
export const write = (root: string, path: string, value: unknown) =>
  Bun.write(
    join(root, path),
    value instanceof Buffer ? new Uint8Array(value) : JSON.stringify(value),
  );
