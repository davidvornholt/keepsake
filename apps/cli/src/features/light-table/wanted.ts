import { Effect, Option } from 'effect';
import { judgeOf } from '../../shared/judge.ts';
import { standings } from '../../shared/standing.ts';
import type { OpenShoot, ShootFiles } from '../../shared/store.ts';
import { choicesOf } from './choices.ts';
import { isStillChosen } from './hand-over.ts';

/**
 * The photos the owner took out whose taking out waits, such as for a
 * publish to finish: they count as out already, so nothing is paid for them.
 */
export const leavingOf = (files: ShootFiles) =>
  Effect.map(
    choicesOf(files),
    (all) =>
      new Set(
        all.flatMap(({ photo, wants, failed }) =>
          wants === 'out' && failed === null ? [photo] : [],
        ),
      ),
  );

/**
 * Whether the owner still wants a photo, as the shoot's files say now: it is
 * chosen or in the album, and no choice that waits takes it out.
 */
export const isStillWanted = Effect.fn('isStillWanted')(function* (
  open: OpenShoot,
  photo: string,
) {
  // The choices first: the page notes a photo out before it forgets the
  // choice, so one of the two reads tells of a take-out that ends between.
  const leaving = yield* leavingOf(open.files);
  const known = yield* standings(open, yield* judgeOf(open, Option.none()));
  return isStillChosen(known)({ photo }) && !leaving.has(photo);
});
