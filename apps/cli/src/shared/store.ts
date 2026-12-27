import { createHash } from 'node:crypto';
import { Effect, FileSystem, Option, Path, Schema } from 'effect';
import { Moment, Photo, PickList, Shoot } from './domain.ts';
import { editFiles, editFolderName } from './edit-files.ts';
import { InvalidInput, StepMissing, StoreFailed } from './errors/errors.ts';
import { xdgDirectory } from './xdg.ts';

const storeFailed = (path: string) => (error: { readonly message: string }) =>
  new StoreFailed({ message: `Could not use ${path}: ${error.message}` });

/** Reads a JSON file of keepsake's own, or none when there isn't one yet. */
export const readJson = <S extends Schema.Constraint>(
  schema: S,
  path: string,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(path).pipe(
      Effect.map(Option.some),
      Effect.catchReason('PlatformError', 'NotFound', () => Effect.succeedNone),
      Effect.mapError(storeFailed(path)),
    );
    if (Option.isNone(text)) {
      return Option.none<S['Type']>();
    }
    const value = yield* Schema.decodeUnknownEffect(
      Schema.fromJsonString(schema),
    )(text.value).pipe(Effect.mapError(storeFailed(path)));
    return Option.some(value);
  });

/**
 * Runs `write` on a path beside the target and renames the result over it, so
 * a file that exists is always complete.
 */
export const atomically = <E, R>(
  target: string,
  write: (draft: string) => Effect.Effect<unknown, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = path.dirname(target);
    yield* fs
      .makeDirectory(directory, { recursive: true })
      .pipe(Effect.mapError(storeFailed(directory)));
    // The extension stays last, since ImageMagick reads the format from it.
    const draft = path.join(
      directory,
      `.${crypto.randomUUID()}${path.extname(target)}`,
    );
    yield* write(draft).pipe(
      Effect.andThen(
        fs.rename(draft, target).pipe(Effect.mapError(storeFailed(target))),
      ),
      Effect.ensuring(fs.remove(draft, { force: true }).pipe(Effect.ignore)),
    );
  });

const indentation = 2;

export const writeJson = <S extends Schema.Constraint>(
  schema: S,
  path: string,
  value: S['Type'],
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* Schema.encodeUnknownEffect(
      Schema.fromJsonString(schema, { space: indentation }),
    )(value).pipe(Effect.mapError(storeFailed(path)));
    yield* atomically(path, (draft) =>
      fs
        .writeFileString(draft, `${text}\n`)
        .pipe(Effect.mapError(storeFailed(path))),
    );
  });

export const writeBytes = (target: string, bytes: Uint8Array) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* atomically(target, (draft) =>
      fs.writeFile(draft, bytes).pipe(Effect.mapError(storeFailed(target))),
    );
  });

/** Whether a file of keepsake's own exists already. */
export const exists = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.exists(path).pipe(Effect.mapError(storeFailed(path)));
  });

export const readBytes = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFile(path).pipe(Effect.mapError(storeFailed(path)));
  });

/** The SHA-256 of a file, which tells one version of it from another. */
export const digestOf = (file: string) =>
  Effect.map(readBytes(file), (bytes) =>
    createHash('sha256').update(bytes).digest('hex'),
  );

/** Where every shoot has its folder. */
export const shootsDirectory = Effect.gen(function* () {
  const path = yield* Path.Path;
  const data = yield* xdgDirectory('XDG_DATA_HOME', '.local/share');
  return path.join(data, 'keepsake', 'shoots');
});

/**
 * The lock the page's server holds while it runs. No shoot's name starts
 * with a dot, so it is no shoot's lock.
 */
export const serverLock = Effect.gen(function* () {
  const path = yield* Path.Path;
  return path.join(yield* shootsDirectory, '..', 'locks', '.serve');
});

/** Where the edit of a photo of the shoot keeps everything. */
const editFilesIn = (path: Path.Path, root: string) => (photo: string) => {
  const directory = path.join(root, 'edits', editFolderName(photo));
  const base = path.basename(photo);
  const files = editFiles(path, directory, base);
  const changes = path.join(directory, 'correction');
  const startOver = path.join(directory, 'start-over');
  return {
    ...files,
    /** An edit that starts a finished photo over, which stays until that is done. */
    startOver: {
      ...editFiles(path, startOver, base),
      camera: files.camera,
      /** What is moved in once it is done, which goes on where it stopped. */
      movingIn: path.join(startOver, 'moving-in.json'),
    },
    /** A change to the finished photo, which stays until that is done. */
    correction: {
      ...editFiles(path, changes, base),
      camera: files.camera,
      final: files.final,
      /** A finished photo made anew, which is moved in with its record. */
      newFinal: path.join(changes, `${base}-keepsake.jpg`),
      movingIn: path.join(changes, 'moving-in.json'),
      /**
       * What the change is asked for. Its `wish` is what the photo's edit
       * wants in all once a change to all of it is moved in.
       */
      request: path.join(changes, 'request.json'),
      /** Where the user wants a change. */
      areas: path.join(changes, 'areas.json'),
      /** What has to change, and where. */
      places: path.join(changes, 'places.json'),
      /** What an attempt starts from, in the size the image model makes. */
      inputOf: (attempt: number) => path.join(changes, `input-${attempt}.jpg`),
      /** The finished photo with the changes of a version. */
      candidate: (attempt: number, number: number) =>
        path.join(changes, `candidate-${attempt}-${number}.png`),
      /** Which of them is best at each place. */
      choices: (attempt: number) =>
        path.join(changes, `choices-${attempt}.json`),
      /** The same for the places that were looked at at once. */
      choicesOf: (attempt: number, group: number) =>
        path.join(changes, `choices-${attempt}-${group}.json`),
      /** The finished photo with the best of them. */
      result: (attempt: number) => path.join(changes, `result-${attempt}.png`),
      /** What came of it. */
      outcome: path.join(changes, 'outcome.json'),
    },
  };
};

/** Where what the models think of the moments is kept, by model. */
const verdictFilesIn = (path: Path.Path, root: string) => {
  const folderOf = (kind: string, model: string) =>
    path.join(root, kind, model.replaceAll('/', '--'));
  const answersIn = (kind: string, model: string, moment: string) =>
    path.join(
      folderOf(path.join('cull-answers', kind), model),
      editFolderName(moment),
    );
  return {
    /** A folder for each model that judged the shoot. */
    judges: path.join(root, 'verdicts'),
    verdicts: (model: string) => folderOf('verdicts', model),
    verdict: (model: string, moment: string) =>
      path.join(folderOf('verdicts', model), `${moment}.json`),
    /** A benchmark's verdict on a moment as it was rated, not as it is now. */
    ratedVerdict: (model: string, moment: string) =>
      path.join(folderOf('rated-verdicts', model), `${moment}.json`),
    /**
     * Where the answers about a moment are kept until its verdict is, apart
     * from the verdicts, so that a new answer doesn't make the page read them
     * again.
     */
    verdictAnswers: (model: string, moment: string) =>
      answersIn('verdicts', model, moment),
    ratedVerdictAnswers: (model: string, moment: string) =>
      answersIn('rated-verdicts', model, moment),
  };
};

const shootNamePattern = /^[a-z0-9][a-z0-9-]*$/u;

/** Where keepsake keeps everything about one shoot. */
export const shootFiles = Effect.fn('shootFiles')(function* (name: string) {
  if (!shootNamePattern.test(name)) {
    return yield* new InvalidInput({
      message: `A shoot's name has only lowercase letters, digits and hyphens, unlike ${JSON.stringify(name)}.`,
    });
  }
  const path = yield* Path.Path;
  const shoots = yield* shootsDirectory;
  const root = path.join(shoots, name);
  // Beside the shoot's folder, so a shoot can be removed while it is held.
  const locks = path.join(shoots, '..', 'locks');
  return {
    root,
    shoot: path.join(root, 'shoot.json'),
    judge: path.join(root, 'judge.json'),
    photos: path.join(root, 'photos.json'),
    moments: path.join(root, 'moments.json'),
    picks: path.join(root, 'picks.json'),
    /** What the models answered in a pick that hasn't ended yet. */
    pickAnswers: path.join(root, 'pick-answers'),
    /** Why photos that could have been in the album aren't. */
    reasons: path.join(root, 'reasons.json'),
    ratings: path.join(root, 'ratings.json'),
    /** The moments the owner was asked to rate. */
    toRate: path.join(root, 'to-rate.json'),
    publication: path.join(root, 'publication.json'),
    /** What Immich last had in the album, and what was taken out of it. */
    album: path.join(root, 'album.json'),
    removed: path.join(root, 'removed.json'),
    /** What the owner chose on the page that waits for the shoot to be free. */
    choices: path.join(root, 'choices.json'),
    /** What the owner wants, a file for each mark. */
    marks: path.join(root, 'marks'),
    labels: path.join(root, 'labels.json'),
    spending: path.join(root, 'spending.json'),
    /** Held by the command that changes the shoot. */
    lock: path.join(locks, name),
    /** Held while what is in its album is read or changed. */
    albumLock: path.join(locks, `${name}.album`),
    /**
     * Held while the choice or the album changes: by `pick`, `publish` and
     * `take-out` for as long as they run, and by the page. Not by `edit`, so
     * the owner can change the choice while photos are edited.
     */
    choiceLock: path.join(locks, `${name}.choice`),
    /**
     * Held while a photo's finished file changes, by `edit`, and while the
     * page publishes it, so what is published is what was hashed.
     */
    photoLock: (photo: string) =>
      path.join(locks, `${name}.photo-${editFolderName(photo)}`),
    /**
     * Held by the page's server for as long as it carries out what was
     * handed over in the shoot, which tells the page that it does.
     */
    runnerLock: path.join(locks, `${name}.runner`),
    /**
     * Held while the album of a name is looked for and made, by any shoot.
     * Shoot names have no dot, so it is no shoot's lock.
     */
    albumNameLock: (key: string) =>
      path.join(
        locks,
        `album.${createHash('sha256').update(key).digest('hex')}`,
      ),
    /**
     * Held by any shoot while it uploads to Immich, up to noting what it
     * uploaded, and while it looks whether another shoot names an upload it
     * replaced and trashes it. Taken inside the shoot's lock and choice.
     */
    uploadsLock: path.join(locks, '.immich'),
    /** What the command that holds the lock is doing. */
    activity: path.join(root, 'activity.json'),
    /** What the owner handed over, a file for each time. */
    handOvers: path.join(root, 'hand-overs'),
    /** What was spent on what the owner handed over, by its id. */
    handOverSpending: (id: string) =>
      path.join(root, 'hand-over-spending', `${id}.json`),
    /** How the page's server carries out what was handed over. */
    carrying: path.join(root, 'carrying-out.json'),
    /**
     * What a step of the page's server came to, by the id it was given, so
     * the step is never paid for twice when the server stopped before it
     * noted it.
     */
    operation: (id: string) => path.join(root, 'operations', `${id}.json`),
    operations: path.join(root, 'operations'),
    /** The photos an order put into the album, until the owner saw them. */
    added: path.join(root, 'added.json'),
    /** The program that gets the shoot ready for the owner. */
    preparation: path.join(root, 'preparation.json'),
    previews: path.join(root, 'previews'),
    preview: (photo: string) => path.join(root, 'previews', `${photo}.jpg`),
    ...verdictFilesIn(path, root),
    /** The edit command that starts photos over, until it has done all. */
    anew: path.join(root, 'anew.json'),
    edit: editFilesIn(path, root),
  };
});
export type ShootFiles = Effect.Success<ReturnType<typeof shootFiles>>;

/** The names of every shoot on this machine. */
export const shootNames = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* shootsDirectory;
  return yield* fs.readDirectory(directory).pipe(
    Effect.catchReason('PlatformError', 'NotFound', () =>
      Effect.succeed([] as Array<string>),
    ),
    Effect.map((names) => names.filter((name) => shootNamePattern.test(name))),
    Effect.mapError(storeFailed(directory)),
  );
});

const needed = <A>(
  value: Option.Option<A>,
  message: string,
): Effect.Effect<A, StepMissing> =>
  Option.match(value, {
    onNone: () => Effect.fail(new StepMissing({ message })),
    onSome: Effect.succeed,
  });

/** A scanned shoot with its photos and moments. */
export const openShoot = Effect.fn('openShoot')(function* (name: string) {
  const files = yield* shootFiles(name);
  const message = `There is no shoot called ${name}. Run \`keepsake scan <folder> --name ${name} --title "<album name>"\` first; \`keepsake shoots\` lists the ones there are.`;
  const shoot = yield* needed(yield* readJson(Shoot, files.shoot), message);
  const photos = yield* needed(
    yield* readJson(Schema.Array(Photo), files.photos),
    message,
  );
  const moments = yield* needed(
    yield* readJson(Schema.Array(Moment), files.moments),
    message,
  );
  return {
    files,
    shoot,
    photos: new Map(photos.map((photo) => [photo.id, photo] as const)),
    moments,
  };
});
export type OpenShoot = Effect.Success<ReturnType<typeof openShoot>>;

export const readPicks = (files: ShootFiles, name: string) =>
  Effect.gen(function* () {
    return yield* needed(
      yield* readJson(PickList, files.picks),
      `No photos of ${name} are picked yet. Run \`keepsake pick ${name}\` first.`,
    );
  });
