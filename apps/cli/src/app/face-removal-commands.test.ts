import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import {
  asked,
  editLisbon,
  pickLisbon,
  setUp,
  shootFile,
  shootJson,
  tearDown,
} from './command-fixtures.ts';
import { assessment, fakeModels } from './fake-models.ts';
import { shootOf, whileServing } from './light-table-fixtures.ts';

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const marked = { left: 0.1, top: 0.3, right: 0.4, bottom: 0.7 };
const face = { left: 0.15, top: 0.32, right: 0.3, bottom: 0.5 };
const sticker = 'the sticker on her cheek';
const onCheek = { left: 0.2, top: 0.4, right: 0.25, bottom: 0.45 };
const chair = 'the chair beside her';
const beside = { left: 0.32, top: 0.55, right: 0.38, bottom: 0.68 };

/** A woman with a sticker on her cheek, which keepsake keeps with her face. */
const herWithSticker = () => {
  fakeModels.answers.people = {
    people: [
      {
        face,
        outline: [
          { x: 0.12, y: 0.31 },
          { x: 0.31, y: 0.31 },
          { x: 0.31, y: 0.69 },
          { x: 0.12, y: 0.69 },
        ],
      },
    ],
  };
};

const isAboutSticker = (what: string) => what.includes(sticker);

/** What the page says was removed from B. */
const removedOnPage = async () =>
  (await whileServing(shootOf)).photos.find(
    ({ id }: { readonly id: string }) => id === 'B',
  )?.edit?.removed;

/** What a command says wasn't done. */
const notDoneIn = (result: {
  readonly notDone: ReadonlyArray<{ readonly what: string }>;
}) => result.notDone.map(({ what }) => what);

describe('keepsake edit, removing what is on a face', () => {
  it('says that a change leaves it on the face', async () => {
    await pickLisbon();
    await editLisbon('B');
    await Bun.write(
      shootFile('marks', 'one.json'),
      JSON.stringify({
        id: 'one',
        photo: 'B',
        note: 'Remove the sticker and the chair',
        boxes: [marked],
        madeAt: '2026-04-01T10:00:00Z',
        handedOverAt: '2026-04-01T11:00:00Z',
        answer: null,
        seenAt: null,
      }),
    );
    herWithSticker();
    fakeModels.answers.places = {
      everywhere: false,
      bringsBack: false,
      notPossible: [],
      places: [
        { part: 0, what: sticker, isRemoval: true, box: onCheek },
        { part: 0, what: chair, isRemoval: true, box: beside },
      ],
    };
    // The reviewer takes the version at every place it is shown.
    fakeModels.answers.choices = ({ texts }) => ({
      places: texts.some((text) => text.includes(sticker))
        ? [
            { place: 1, best: 1, notes: 'Clean' },
            { place: 2, best: 1, notes: 'Clean' },
          ]
        : [{ place: 1, best: 1, notes: 'Clean' }],
    });
    const result = await editLisbon('--mark', 'one', '--budget', '5');
    expect(result.edited).toBe(1);
    const notDone = notDoneIn(result);
    expect(notDone).toHaveLength(1);
    expect(notDone.every(isAboutSticker)).toBe(true);
    expect(notDone[0]).toContain('face');
    expect(fakeModels.edits.at(-1)?.prompt).not.toContain(sticker);
  });

  it('says that an edit leaves it on the face', async () => {
    await pickLisbon();
    herWithSticker();
    fakeModels.answers.removals = {
      remove: [
        { what: sticker, box: onCheek },
        { what: chair, box: beside },
      ],
    };
    const result = await editLisbon('B', '--wish', 'Remove the sticker');
    expect(result.edited).toBe(1);
    const notDone = notDoneIn(result);
    expect(notDone).toHaveLength(1);
    expect(notDone.every(isAboutSticker)).toBe(true);
    expect(notDone[0]).toContain('face');
    // No version is asked for it, nor turned down because it is still there.
    const prompt = fakeModels.edits[0]?.prompt ?? '';
    expect(prompt).toContain(`- ${chair}`);
    expect(prompt).toContain(`stay as they are:\n- ${sticker}`);
    for (const name of ['assessment', 'faults'] as const) {
      expect(asked(name)[0]?.texts.join(' ')).toContain(
        `isn’t possible, since the people were put back from the original. It is no fault that it wasn’t done, nor that they look as they do in the original there:\n- ${sticker}`,
      );
    }
    // Neither the page nor a change counts it as taken out.
    expect(await removedOnPage()).toEqual([{ what: chair, box: beside }]);
    await editLisbon('B', '--wish', 'Warmer');
    const question = asked('places')[0]?.texts.join(' ') ?? '';
    expect(question).toContain(`- ${chair}`);
    expect(question).not.toContain(sticker);
  });
});

const bird = { left: 0.1, top: 0.1, right: 0.3, bottom: 0.6 };
const focus = 'Have every face in focus';
const wish = 'Remove the chair and have every face in focus';

describe('keepsake edit, with a wish to change a face', () => {
  it('does the rest of it and says what stays', async () => {
    await pickLisbon();
    herWithSticker();
    fakeModels.answers.removals = { remove: [{ what: chair, box: beside }] };
    fakeModels.answers['not-possible'] = { notPossible: [focus] };
    // The reviewer turns a version down unless it knows that the faces stay.
    fakeModels.answers.assessment = ({ texts }) => ({
      assessments: [1, 2].map((version) =>
        assessment(version, {
          withoutErrors: texts.some((text) =>
            text.includes(`no fault that it wasn’t done`),
          ),
        }),
      ),
    });
    const result = await editLisbon('B', '--wish', wish);
    expect(result).toMatchObject({ edited: 1, keptFromCamera: [] });
    expect(notDoneIn(result)).toEqual([
      `${focus}. It would change people, and keepsake keeps them as the photo shows them, apart from their light.`,
    ]);
    // The two versions of one attempt.
    expect(fakeModels.edits).toHaveLength(2);
    expect(fakeModels.edits[0]?.prompt).toContain(
      `stay as they are:\n- ${focus}`,
    );
    expect(asked('faults')[0]?.texts.join(' ')).toContain(`- ${focus}`);
  });

  it('doesn’t ask about a photo without people', async () => {
    await pickLisbon();
    fakeModels.answers.animals = { animals: [{ part: 0, box: bird }] };
    await editLisbon('B', '--wish', wish);
    expect(asked('not-possible')).toEqual([]);
  });

  it('says what stays also when no version passes', async () => {
    await pickLisbon();
    herWithSticker();
    fakeModels.answers.removals = { remove: [{ what: sticker, box: onCheek }] };
    fakeModels.answers['not-possible'] = { notPossible: [focus] };
    const notes = 'The wall is gone.';
    fakeModels.answers.assessment = {
      assessments: [assessment(1, { samePlace: false, notes })],
    };
    const result = await editLisbon(
      'B',
      '--wish',
      `Remove the sticker. ${focus}.`,
    );
    expect(result.keptFromCamera).toHaveLength(1);
    const notDone = notDoneIn(result);
    expect(notDone).toHaveLength(3);
    expect(notDone[0]).toBe(notes);
    expect(notDone[1]).toStartWith(sticker);
    expect(notDone[2]).toStartWith(focus);
  });

  it('pays for no version of a change that is only about it', async () => {
    await pickLisbon();
    await editLisbon('B');
    const before = fakeModels.edits.length;
    fakeModels.answers.places = {
      everywhere: false,
      bringsBack: false,
      notPossible: [focus],
      places: [],
    };
    const result = await editLisbon('B', '--wish', focus);
    expect(fakeModels.edits).toHaveLength(before);
    const notDone = notDoneIn(result);
    expect(notDone).toHaveLength(2);
    expect(notDone[0]).toStartWith(`${focus}. It would change people`);
    expect(notDone[1]).toContain('nothing else');
  });

  it('changes the other places and says what stays', async () => {
    await pickLisbon();
    await editLisbon('B');
    fakeModels.answers.places = {
      everywhere: false,
      bringsBack: false,
      notPossible: [focus],
      places: [{ part: 0, what: chair, isRemoval: true, box: beside }],
    };
    fakeModels.answers.choices = {
      places: [{ place: 1, best: 1, notes: 'Clean' }],
    };
    const result = await editLisbon('B', '--wish', wish);
    expect(result.edited).toBe(1);
    expect(notDoneIn(result)).toHaveLength(1);
    expect(fakeModels.edits.at(-1)?.prompt).not.toContain(focus);
    expect(await shootJson('edits', 'B', 'not-possible.json')).toEqual([focus]);
  });

  it('knows in a change to all of the photo what its places couldn’t do', async () => {
    await pickLisbon();
    await editLisbon('B');
    herWithSticker();
    const smile = 'Make her smile';
    fakeModels.answers.places = {
      everywhere: true,
      bringsBack: false,
      notPossible: [focus],
      places: [],
    };
    // The second question finds only what the first one missed.
    fakeModels.answers['not-possible'] = { notPossible: [smile] };
    const result = await editLisbon(
      'B',
      '--wish',
      `Warmer. ${focus}. ${smile}.`,
    );
    expect(asked('not-possible')[0]?.texts.join(' ')).toContain(`- ${focus}`);
    for (const what of [focus, smile]) {
      expect(fakeModels.edits.at(-1)?.prompt).toContain(`- ${what}`);
      expect(asked('assessment').at(-1)?.texts.join(' ')).toContain(
        `- ${what}`,
      );
    }
    expect(notDoneIn(result).map((what) => what.split('.')[0])).toEqual([
      focus,
      smile,
    ]);
  });

  it('changes all of the photo and says only what stays of this wish', async () => {
    await pickLisbon();
    herWithSticker();
    fakeModels.answers['not-possible'] = { notPossible: [focus] };
    fakeModels.answers.removals = { remove: [{ what: sticker, box: onCheek }] };
    await editLisbon('B', '--wish', `Remove the sticker. ${focus}.`);
    // The earlier wish was answered for before, so the question leaves it out.
    fakeModels.answers['not-possible'] = { notPossible: [] };
    const result = await editLisbon('B', '--wish', 'Warmer');
    expect(result).toMatchObject({ edited: 1, notDone: [] });
    expect(fakeModels.edits.at(-1)?.prompt).toContain(`- ${focus}`);
    // Asked for again, it is answered for again.
    fakeModels.answers.places = {
      everywhere: true,
      bringsBack: false,
      notPossible: [focus],
      places: [],
    };
    const again = await editLisbon('B', '--wish', `Cooler. ${focus}.`);
    expect(notDoneIn(again)).toHaveLength(1);
  });
});
