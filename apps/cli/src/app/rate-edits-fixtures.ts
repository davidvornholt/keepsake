import { cp, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fake, scanLisbon, shootFile } from './command-fixtures.ts';

// Copies of the made-up Lisbon shoot that edited photos with image models,
// for comparing their edits.

export const shootsFolder = () => join(fake.home, 'data', 'keepsake', 'shoots');

export type Edit = {
  readonly version: 'ai' | 'camera';
  /** The image model, when it isn't the shoot's own. */
  readonly model?: string;
  /** What the camera's crop holds, the same in every shoot unless given. */
  readonly crop?: string;
  /** The versions of each attempt, and which the review let pass. */
  readonly attempts?: ReadonlyArray<{
    readonly versions: ReadonlyArray<number>;
    readonly good: ReadonlyArray<number>;
  }>;
  /** The files of versions there are, such as `version-2-kept.png`. */
  readonly files?: ReadonlyArray<string>;
};

type Edits = ReadonlyArray<readonly [photo: string, edit: Edit]>;

const writeJson = (path: string, value: unknown) =>
  Bun.write(path, JSON.stringify(value));

const whole = { left: 0, top: 0, right: 1, bottom: 1 };

/** The files of a shoot's edit of a photo. */
const writeEdit = (
  folder: string,
  model: string,
  [
    photo,
    {
      version,
      model: own = model,
      crop = 'the crop',
      attempts = [],
      files = [],
    },
  ]: Edits[number],
) =>
  Promise.all([
    writeJson(join(folder, 'edit.json'), {
      photo,
      version,
      model: own,
      crop: { box: whole, subject: whole, reason: 'All of it.' },
      review: 'Fine.',
      attempts: attempts.length,
      removed: [],
    }),
    Bun.write(join(folder, 'input.jpeg'), crop),
    ...(version === 'ai'
      ? [Bun.write(join(folder, `${photo}-keepsake.jpg`), 'an edit')]
      : []),
    ...attempts.flatMap(({ versions, good }, at) => [
      writeJson(join(folder, `attempt-${at + 1}.json`), versions),
      writeJson(join(folder, `attempt-${at + 1}-review.json`), {
        good,
        notes: 'Looked at.',
      }),
    ]),
    ...files.map((file) => Bun.write(join(folder, file), 'a version')),
  ]);

/** What the review cost, which a comparison leaves out. */
const reviewDollars = 100;

const spent = (dollars: number) => ({
  calls: 1,
  inputTokens: 1,
  outputTokens: 1,
  dollars,
});

/** A copy of the scanned shoot that edited photos with an image model. */
export const editedCopy = async (
  name: string,
  model: string,
  edits: Edits,
  {
    dollars = 0,
    others = [],
  }: {
    /** What the shoot paid its image model. */
    readonly dollars?: number;
    /** What the shoot paid other image models. */
    readonly others?: ReadonlyArray<readonly [model: string, dollars: number]>;
  } = {},
) => {
  const root = join(shootsFolder(), name);
  await cp(shootFile(), root, { recursive: true });
  const shoot = JSON.parse(await readFile(join(root, 'shoot.json'), 'utf8'));
  await Promise.all([
    writeJson(join(root, 'shoot.json'), { ...shoot, name }),
    // What the review cost doesn't count.
    writeJson(
      join(root, 'spending.json'),
      Object.fromEntries([
        [model, spent(dollars)],
        ...others.map(([other, paid]) => [other, spent(paid)]),
        ['claude/claude-opus-5-5', spent(reviewDollars)],
      ]),
    ),
    ...edits.map((edit) =>
      writeEdit(join(root, 'edits', edit[0]), model, edit),
    ),
  ]);
};

export const finished: Edit = { version: 'ai' };
const drawn: Edit = {
  version: 'camera',
  attempts: [{ versions: [1], good: [] }],
  files: ['version-1.png'],
};

/** Three shoots that edited B and C; only two of them edited A1. */
export const threeShoots = async () => {
  await scanLisbon();
  await editedCopy(
    'one',
    'openai/image@medium',
    [
      ['A1', finished],
      ['B', finished],
      ['C', finished],
    ],
    { dollars: 3 },
  );
  await editedCopy(
    'two',
    'openai/image@high',
    [
      ['A1', finished],
      ['B', drawn],
      ['C', finished],
    ],
    { dollars: 6 },
  );
  await editedCopy('three', 'vertex/other@high', [
    ['B', finished],
    ['C', drawn],
  ]);
};
