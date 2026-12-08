import { fakeModels, verdictAnswer } from './fake-models.ts';

/** Lets the model rank both frames of the burst, the second one first. */
export const likeBothFrames = (further: ReadonlyArray<object>) => {
  const focus = verdictAnswer.ranking[0]?.focus;
  fakeModels.answers.judgement = (question: { images: number }) =>
    question.images === 2
      ? {
          ...verdictAnswer,
          ranking: [
            { frame: 1, focus },
            { frame: 2, focus },
          ],
        }
      : verdictAnswer;
  fakeModels.answers.check = {
    ranking: [2, 1],
    score: 9,
    description: 'A heron flies.',
    reason: 'The second is sharp.',
    further,
  };
};
