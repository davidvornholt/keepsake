import { describe, expect, it } from 'bun:test';
import { basename, dirname, extname } from 'node:path';
import { BunServices } from '@effect/platform-bun';
import { ConfigProvider, Effect } from 'effect';
import { shootFiles } from './store.ts';

const files = await Effect.runPromise(
  shootFiles('lisbon').pipe(
    Effect.provide(BunServices.layer),
    Effect.provide(
      ConfigProvider.layer(ConfigProvider.fromDotEnvContents('HOME=/home/me')),
    ),
  ),
);

type Named = { readonly name: string; readonly path: string };

/** Every path in what the store answers, with what it is called there. */
const pathsIn = (value: unknown, name = ''): ReadonlyArray<Named> => {
  if (typeof value === 'string') {
    return [{ name, path: value }];
  }
  if (typeof value === 'function') {
    // Which attempt, version or round it is for.
    return pathsIn(value(1, 1), name);
  }
  return Object.entries(value ?? {}).flatMap(([key, inner]) =>
    pathsIn(inner, name === '' ? key : `${name}.${key}`),
  );
};

/**
 * Every path that depends on a photo, or on a moment, which is named by one.
 * A new entry is found on its own, and takes the photo last.
 */
const pathsOf = (photo: string): ReadonlyArray<Named> =>
  Object.entries(files).flatMap(([name, value]) => {
    if (typeof value !== 'function') {
      return [];
    }
    const of = value as (...names: ReadonlyArray<string>) => unknown;
    return pathsIn(of.length > 1 ? of('azure/model', photo) : of(photo), name);
  });

/** What of a photo lies in a folder or file that is another one's. */
const insideOther = (photo: string, other: string) => {
  const others = pathsOf(other);
  return pathsOf(photo)
    .filter(({ path }) =>
      others.some(
        (one) => path === one.path || path.startsWith(`${one.path}/`),
      ),
    )
    .map(({ name }) => `${name} of ${photo} is in a folder of ${other}`);
};

/** The names that keepsake gives its own files beside those of a photo. */
const ownNames = new Set(
  pathsOf('A')
    .filter(({ name }) => name.startsWith('edit.'))
    .map(({ path }) => basename(path, extname(path)))
    .filter((name) => !name.startsWith('A')),
);

/** What of a photo's edit is the same file as something else of it. */
const sameFiles = (photo: string) => {
  const edit = files.edit(photo);
  return [edit, edit.startOver, edit.correction].flatMap((part) => {
    // What a part shares with the edit it belongs to is in another folder.
    const paths = pathsIn(part).filter(
      ({ name, path }) =>
        !name.includes('.') && dirname(path) === part.directory,
    );
    return paths
      .filter(({ path }, index) =>
        paths.some((one, other) => other !== index && one.path === path),
      )
      .map(({ name }) => `${name} of ${photo}`);
  });
};

describe('shootFiles', () => {
  it('keeps nothing of a photo inside what is another one’s', () => {
    // A photo, and others in folders that are named like it or its files.
    const photos = ['A', 'A/B', 'A/correction', 'A/B/C', 'A~sB'];
    const shared = photos.flatMap((photo) =>
      photos
        .filter((other) => other !== photo)
        .flatMap((other) => insideOther(photo, other)),
    );
    expect(shared).toEqual([]);
  });

  it('keeps a photo named like one of keepsake’s files apart from it', () => {
    expect([...ownNames]).toContain('input');
    expect([...ownNames].flatMap(sameFiles)).toEqual([]);
  });
});
