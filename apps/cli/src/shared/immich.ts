import { Effect, Schema } from 'effect';
import { InvalidInput, ToolFailed } from './errors/errors.ts';
import { toolText } from './tools.ts';

// keepsake reaches Immich through the photos command, so it needs no key of
// its own: https://github.com/davidvornholt/photos

/**
 * A schema that says something about an answer. Immich can answer that it
 * refused a part of what it was asked, which a schema of anything would hide.
 */
type Telling<S extends Schema.Constraint> = unknown extends S['Type']
  ? { readonly mustSay: 'what the answer has to hold, and what it refused' }
  : S;

const photos = Effect.fn('photos')(function* <S extends Schema.Constraint>(
  schema: S & Telling<S>,
  args: ReadonlyArray<string>,
) {
  const text = yield* toolText('photos', args);
  return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(
    text,
  ).pipe(
    Effect.mapError(
      (error) =>
        new ToolFailed({
          message: `photos ${args[0] ?? ''} answered with something unexpected: ${error.message}`,
        }),
    ),
  );
});

const Named = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** The name of the account the album belongs to. */
  owner: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The other accounts it is shared with. */
  sharedWith: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: Schema.String })),
  ),
  /** The days of its first and last photo, null while it has none. */
  firstTakenOn: Schema.optionalKey(Schema.NullOr(Schema.String)),
  lastTakenOn: Schema.optionalKey(Schema.NullOr(Schema.String)),
});
const NamedList = Schema.Array(Named);

export type NamedAlbum = typeof Named.Type;

/** Every album, the owner's own and those shared with them. */
export const listAlbums = photos(NamedList, ['albums', 'list']);

/**
 * An album's name as the owner tells names apart: not by case, nor by spaces
 * at the ends. The page compares them the same way.
 */
export const albumNameKey = (name: string) => name.trim().toLowerCase();

export const isSameName = (one: string, other: string) =>
  albumNameKey(one) === albumNameKey(other);

/** The albums of these with this name. */
export const albumsNamed = (
  albums: ReadonlyArray<NamedAlbum>,
  name: string,
): ReadonlyArray<NamedAlbum> =>
  albums.filter((candidate) => isSameName(candidate.name, name));

/** When an album's photos were taken, to tell albums of one name apart. */
const takenWhen = ({ firstTakenOn, lastTakenOn }: NamedAlbum) => {
  if (firstTakenOn === undefined || firstTakenOn === null) {
    return 'one without photos';
  }
  const last = lastTakenOn ?? firstTakenOn;
  return last === firstTakenOn
    ? `one with photos of ${firstTakenOn}`
    : `one with photos from ${firstTakenOn} to ${last}`;
};

/**
 * The album of these with this name, if there is one. Albums are told apart
 * by their id, so a name two albums share names none of them, and the
 * message says what else to do than rename all but one of them.
 */
export const uniqueNamed = Effect.fn('uniqueNamed')(function* (
  albums: ReadonlyArray<NamedAlbum>,
  name: string,
  otherwise: string,
) {
  const same = albumsNamed(albums, name);
  if (same.length > 1) {
    return yield* new InvalidInput({
      message: `Immich has ${same.length} albums called ${name}: ${same.map(takenWhen).join(', ')}. keepsake can't tell which one is meant, so it published nothing. Rename all but one of them in Immich, ${otherwise}.`,
    });
  }
  return same[0];
});

/** The album with this id, under the name it has now, unless it is gone. */
export const albumWithId = Effect.fn('albumWithId')(function* (id: string) {
  return (yield* listAlbums).find((candidate) => candidate.id === id);
});

export const createAlbum = (name: string) =>
  // A name can start with a hyphen, which `--` keeps from being a flag.
  photos(Named, ['albums', 'create', '--', name]);

/** What Immich didn't change of what it was asked to, and why. */
const Unchanged = Schema.Array(
  Schema.Struct({ id: Schema.String, reason: Schema.String }),
);

const Uploaded = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      status: Schema.String,
      assetId: Schema.optionalKey(Schema.String),
      trashed: Schema.optionalKey(Schema.Boolean),
      reason: Schema.optionalKey(Schema.String),
    }),
  ),
  album: Schema.optionalKey(
    Schema.Struct({ added: Schema.Array(Schema.String), unchanged: Unchanged }),
  ),
});

/** Why Immich didn't put an asset into the album, if it didn't. */
const notAdded = (asset: string, album: (typeof Uploaded.Type)['album']) => {
  if (album?.added.includes(asset) === true) {
    return;
  }
  const unchanged = album?.unchanged.find(({ id }) => id === asset);
  if (unchanged === undefined) {
    return 'it did not say whether it did';
  }
  // Immich's reason for a photo that was in the album already.
  return unchanged.reason === 'duplicate' ? undefined : unchanged.reason;
};

/**
 * Uploads a file into an album, and says what Immich did: the asset's id,
 * also when Immich had the file, whether it made a new asset of it, and
 * whether this upload put the asset into the album rather than finding it
 * there.
 */
export const uploadInto = Effect.fn('uploadInto')(function* (
  file: string,
  album: string | null,
) {
  const answer = yield* photos(Uploaded, [
    'upload',
    file,
    ...(album === null ? [] : ['--album', album]),
  ]);
  const [result] = answer.files;
  if (result?.assetId === undefined) {
    return yield* new ToolFailed({
      message: `Immich did not take ${file}: ${result?.reason ?? 'no reason given'}`,
    });
  }
  if (result.trashed === true) {
    return yield* new ToolFailed({
      message: `${file} is in Immich's trash. Restore it with \`photos restore ${result.assetId}\`.`,
    });
  }
  const refused =
    album === null ? undefined : notAdded(result.assetId, answer.album);
  if (refused !== undefined) {
    return yield* new ToolFailed({
      message: `Immich took ${file} as ${result.assetId} but did not put it into the album: ${refused}`,
    });
  }
  return {
    asset: result.assetId,
    created: result.status === 'created',
    added: answer.album?.added.includes(result.assetId) === true,
  };
});

/** Uploads a file into no album and returns its asset's id, also when Immich had it. */
export const uploadPhoto = (file: string) =>
  Effect.map(uploadInto(file, null), ({ asset }) => asset);

const Stack = Schema.Struct({ primaryAssetId: Schema.String });

/** Puts photos on top of each other, so the timeline shows the first. */
export const stackPhotos = (top: string, below: string) =>
  photos(Stack, ['stacks', 'create', top, below]);

/** Creates a tag unless there is one with this name. */
export const ensureTag = Effect.fn('ensureTag')(function* (tag: string) {
  const tags = yield* photos(NamedList, ['tags', 'list']);
  if (!tags.some(({ name }) => name === tag)) {
    yield* photos(Named, ['tags', 'create', tag]);
  }
});

const Trashed = Schema.Struct({
  trashed: Schema.Array(Schema.Struct({ id: Schema.String })),
  alreadyInTrash: Schema.Array(Schema.String),
});

/**
 * Moves uploads to Immich's trash, which keeps them for a while and from
 * which `photos restore` brings them back. Nothing is deleted for good.
 */
export const trashPhotos = (assets: ReadonlyArray<string>) =>
  photos(Trashed, ['trash', ...assets]);

const Shown = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    trashed: Schema.Boolean,
    albums: Schema.Array(
      Schema.Struct({ id: Schema.String, name: Schema.String }),
    ),
  }),
);

/** The albums that show each of these assets, which are none in the trash. */
export const albumsShowing = Effect.fn('albumsShowing')(function* (
  assets: ReadonlyArray<string>,
) {
  const shown = yield* photos(Shown, ['show', ...assets]);
  return new Map(
    shown.map(({ id, trashed, albums }) => [id, trashed ? [] : albums]),
  );
});

const Refusals = Schema.Struct({ unchanged: Unchanged });

/** Gives a photo a tag, unless it has it. */
export const tagPhoto = Effect.fn('tagPhoto')(function* (
  tag: string,
  asset: string,
) {
  const { unchanged } = yield* photos(Refusals, ['tags', 'add', tag, asset]);
  // Immich's reason for a photo that has the tag already.
  const refused = unchanged.find(({ reason }) => reason !== 'duplicate');
  if (refused !== undefined) {
    return yield* new ToolFailed({
      message: `Immich did not give ${asset} the tag ${tag}: ${refused.reason}`,
    });
  }
});

const Page = Schema.Struct({
  album: Schema.Struct({ id: Schema.String, name: Schema.String }),
  nextCursor: Schema.optionalKey(Schema.NullOr(Schema.String)),
  assets: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      favorite: Schema.Boolean,
      trashed: Schema.Boolean,
    }),
  ),
});
export type Asset = (typeof Page.Type)['assets'][number];

const pageSize = '1000';

/** Every photo of an album that isn't in the trash. */
export const albumAssets = Effect.fn('albumAssets')(function* (id: string) {
  const assets: Array<Asset> = [];
  let cursor: string | null = null;
  do {
    const page: typeof Page.Type = yield* photos(Page, [
      'albums',
      'show',
      id,
      '--limit',
      pageSize,
      ...(cursor === null ? [] : ['--cursor', cursor]),
    ]);
    assets.push(...page.assets.filter(({ trashed }) => !trashed));
    cursor = page.nextCursor ?? null;
  } while (cursor !== null);
  return assets;
});

/**
 * Takes photos out of an album and returns those Immich refused to take out,
 * with its reason. They stay in the library.
 */
export const removeFromAlbum = Effect.fn('removeFromAlbum')(function* (
  album: string,
  assets: ReadonlyArray<string>,
) {
  const { unchanged } = yield* photos(Refusals, [
    'albums',
    'remove',
    album,
    ...assets,
  ]);
  // Immich's reason for a photo that wasn't in the album.
  return unchanged.filter(({ reason }) => reason !== 'not_found');
});

const Updated = Schema.Array(
  Schema.Struct({ id: Schema.String, favorite: Schema.Boolean }),
);

/** Gives a photo the favorite mark, or takes it away. */
export const markFavorite = Effect.fn('markFavorite')(function* (
  asset: string,
  isFavorite: boolean,
) {
  const updated = yield* photos(Updated, [
    'update',
    asset,
    isFavorite ? '--favorite' : '--no-favorite',
  ]);
  if (
    !updated.some(({ id, favorite }) => id === asset && favorite === isFavorite)
  ) {
    return yield* new ToolFailed({
      message: `Immich did not ${isFavorite ? 'mark' : 'unmark'} ${asset} as a favorite.`,
    });
  }
});

const Status = Schema.Struct({
  server: Schema.String,
  /** The name of the account, unless the key may not read it. */
  user: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/** The web address of Immich. */
export const immichServer = Effect.map(
  photos(Status, ['status']),
  ({ server }) => server,
);

/** The name of the account photos is signed in to, if it may read it. */
export const signedInUser = Effect.map(
  photos(Status, ['status']),
  ({ user }) => user ?? null,
);

/**
 * Whether the album is the account's own, or undefined when photos can't
 * tell. Accounts are told apart by their name here, so an album shared by a
 * namesake counts as not the account's own.
 */
export const isOwnAlbum = (album: NamedAlbum, user: string | null) =>
  user === null || album.owner === undefined || album.owner === null
    ? undefined
    : album.owner === user &&
      !(album.sharedWith ?? []).some(({ name }) => name === user);
