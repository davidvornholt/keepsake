import { Effect } from 'effect';
import { readCredentials } from '../../shared/credentials.ts';
import { defaultImageModel, holdForOneEdit } from '../../shared/models.ts';
import { tellingProblems } from '../../shared/problems.ts';
import { dollarsForOneEdit } from '../../shared/spending.ts';
import { limitFor } from './headroom.ts';

export const gptImage = 'openai/gpt-image-2.6-sunburst';

const nano = {
  model: defaultImageModel,
  title: 'Nano Banana 3',
  description: 'Stays closer to the original photo.',
  perEdit: dollarsForOneEdit,
  hold: holdForOneEdit(defaultImageModel),
} as const;

const gpt = {
  model: gptImage,
  title: 'GPT-Image-2.6',
  description: 'Makes bolder changes that can look artificial.',
  // Two large versions at about 10,000 output tokens each.
  perEdit: 0.6,
  hold: holdForOneEdit(gptImage),
} as const;

export type Editor = {
  readonly model: typeof defaultImageModel | typeof gptImage;
  readonly title: string;
  readonly description: string;
  readonly perEdit: number;
  readonly hold: number;
};

/** Only the choices, never the keys, go to the page. */
export const availableEditors = Effect.map(
  readCredentials,
  ({ vertex, openai }): ReadonlyArray<Editor> => [
    ...(vertex?.apiKey && vertex.endpoint ? [nano] : []),
    ...(openai?.apiKey ? [gpt] : []),
  ],
  // A damaged credentials file must not prevent browsing or publishing.
).pipe(
  tellingProblems('image models'),
  Effect.orElseSucceed(() => []),
);

/** A stopped edit keeps its price even if its key has since been removed. */
export const moreFor = (model: Editor['model'], photos: number) => {
  const editor = model === gptImage ? gpt : nano;
  return limitFor(Math.max(1, photos) * editor.perEdit, editor);
};
