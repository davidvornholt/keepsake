import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import {
  asked,
  editLisbon,
  pickLisbon,
  setUp,
  tearDown,
} from './command-fixtures.ts';
import {
  type AnswerName,
  type Asked,
  assessment,
  fakeModels,
} from './fake-models.ts';

// An answer costs money, so one that came is never asked for again because a
// later question failed.

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

const failing = () => new Response(null, { status: 400 });

/** Fails at this question the second time it is asked. */
const failSecond = (name: AnswerName, answer: object) => {
  fakeModels.answers[name] = () =>
    asked(name).length === 2 ? failing() : answer;
};

/** What a question asked about, as far as it has pictures. */
const shown = (question: Asked | undefined) => ({
  images: question?.images,
  texts: question?.texts,
});

describe('keepsake edit, after a question of several failed', () => {
  it('doesn’t ask again for the framings it was proposed', async () => {
    await pickLisbon();
    const subject = { left: 0.4, top: 0.4, right: 0.5, bottom: 0.5 };
    const box = { left: 0.3, top: 0.3, right: 0.6, bottom: 0.6 };
    fakeModels.answers.crops = {
      subject,
      facing: 'neither',
      belongings: [],
      crops: [{ box, aspect: '4:5', reason: 'Tight.' }],
    };
    fakeModels.answers.choice = failing;
    expect((await editLisbon('B')).failed).toHaveLength(1);
    fakeModels.answers.choice = { best: 2, reason: 'Closer is better.' };
    expect((await editLisbon('B')).edited).toBe(1);
    expect(asked('crops')).toHaveLength(1);
    expect(asked('choice')).toHaveLength(2);
  });

  it('doesn’t ask again about the signs it compared', async () => {
    await pickLisbon();
    fakeModels.answers.signs = {
      signs: Array.from({ length: 25 }, (_, sign) => ({
        part: 1,
        text: `${sign}`,
        box: { left: 0.2, top: 0.2, right: 0.4, bottom: 0.3 },
      })),
    };
    fakeModels.answers.assessment = { assessments: [assessment(1)] };
    failSecond('changed-signs', { changed: [2], gone: [] });
    const once = ['B', '--versions', '1'];
    expect((await editLisbon(...once)).failed).toHaveLength(1);
    expect((await editLisbon(...once)).edited).toBe(1);
    const [first, second, third, ...more] = asked('changed-signs');
    expect(more).toEqual([]);
    expect(first?.images).toBe(40);
    expect(shown(third)).toEqual(shown(second));
  });

  it('doesn’t ask again about the changed places it chose for', async () => {
    await pickLisbon();
    await editLisbon('B');
    fakeModels.answers.places = {
      everywhere: false,
      bringsBack: false,
      notPossible: [],
      // Too many for one question.
      places: Array.from({ length: 5 }, (_, index) => ({
        part: 0,
        what: `Remove chair ${index}`,
        isRemoval: true,
        box: {
          left: index / 5,
          top: 0.4,
          right: index / 5 + 0.05,
          bottom: 0.45,
        },
      })),
    };
    const notes = 'It looks natural';
    failSecond('choices', {
      places: [1, 2, 3, 4].map((place) => ({ place, best: 1, notes })),
    });
    const wished = ['B', '--wish', 'No chairs'];
    expect((await editLisbon(...wished)).failed).toHaveLength(1);
    const result = await editLisbon(...wished);
    expect(result).toMatchObject({ edited: 1, notDone: [], failed: [] });
    const [first, second, third, ...more] = asked('choices');
    expect(more).toEqual([]);
    expect(first?.images).toBeGreaterThan(second?.images ?? 0);
    expect(shown(third)).toEqual(shown(second));
  });
});
