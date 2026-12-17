import { coverage } from './boxes.ts';
import type { Box, Person } from './domain.ts';

const half = 0.5;

/**
 * Whether most of what is to be removed is on someone's face. It stays then,
 * since a face always comes back as the photo shows it.
 */
export const isOnFace = (people: ReadonlyArray<Person>, box: Box): boolean =>
  people.some(({ face }) => {
    const width =
      Math.min(box.right, face.right) - Math.max(box.left, face.left);
    const height =
      Math.min(box.bottom, face.bottom) - Math.max(box.top, face.top);
    return width > 0 && height > 0 && width * height > half * coverage(box);
  });
