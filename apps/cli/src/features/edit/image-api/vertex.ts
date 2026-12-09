import { Effect, Schema } from 'effect';
import { HttpClientRequest } from 'effect/http';
import { aspectNames, ratioOf } from '../../../shared/domain.ts';
import {
  ModelFailed,
  PhotoRefused,
  TryLater,
} from '../../../shared/errors/errors.ts';
import type { Frame, Size } from '../../../shared/pictures.ts';
import type { Usage } from '../../../shared/prices.ts';
import { type Asking, isPassing, type Reached, unreadable } from './asking.ts';

/** The nearest of the shapes keepsake crops to, which Gemini all draws. */
const shapeOf = ({ width, height }: Size) => {
  const ratio = Math.log(width / height);
  const distance = (aspect: (typeof aspectNames)[number]) =>
    Math.abs(Math.log(ratioOf(aspect)) - ratio);
  return [...aspectNames].sort((a, b) => distance(a) - distance(b))[0] ?? '1:1';
};

/** A shape this far off Gemini's can be drawn in it without being seen. */
const unseen = 0.01;
const half = 2;

/**
 * The frame Gemini edits a picture of the given size in: the picture itself
 * when it has one of Gemini's shapes, or else the picture with as much grey on
 * two sides as makes it the nearest of them, which it is drawn in and would
 * otherwise be stretched to.
 */
export const geminiFrame = ({ width, height }: Size): Frame => {
  const ratio = ratioOf(shapeOf({ width, height }));
  if (Math.abs(width / height / ratio - 1) <= unseen) {
    return { left: 0, top: 0, width, height };
  }
  const frameWidth = Math.max(width, Math.round(height * ratio));
  const frameHeight = Math.max(height, Math.round(width / ratio));
  return {
    left: Math.ceil((width - frameWidth) / half),
    top: Math.ceil((height - frameHeight) / half),
    width: frameWidth,
    height: frameHeight,
  };
};

// Gemini's sizes by the longest side they have at least. keepsake asks for
// the smallest that isn't smaller than the picture, and scales the version.
const oneK = 1024;
const twoK = 2048;

const sizeNameOf = ({ width, height }: Size) => {
  const longest = Math.max(width, height);
  if (longest <= oneK) {
    return '1K';
  }
  return longest <= twoK ? '2K' : '4K';
};

const Answer = Schema.Struct({
  candidates: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        content: Schema.optionalKey(
          Schema.Struct({
            parts: Schema.optionalKey(
              Schema.Array(
                Schema.Struct({
                  inlineData: Schema.optionalKey(
                    Schema.Struct({ data: Schema.Uint8ArrayFromBase64 }),
                  ),
                }),
              ),
            ),
          }),
        ),
        finishReason: Schema.optionalKey(Schema.String),
      }),
    ),
  ),
  promptFeedback: Schema.optionalKey(
    Schema.Struct({ blockReason: Schema.optionalKey(Schema.String) }),
  ),
  usageMetadata: Schema.optionalKey(
    Schema.Struct({
      promptTokenCount: Schema.optionalKey(Schema.Int),
      candidatesTokenCount: Schema.optionalKey(Schema.Int),
      thoughtsTokenCount: Schema.optionalKey(Schema.Int),
    }),
  ),
});
type Answer = typeof Answer.Type;

const Problem = Schema.Struct({
  error: Schema.Struct({ message: Schema.optionalKey(Schema.String) }),
});

/** Why Gemini stops without an image when its rules refuse a photo. */
const refusals = new Set([
  'SAFETY',
  'IMAGE_SAFETY',
  'PROHIBITED_CONTENT',
  'IMAGE_PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'RECITATION',
  'IMAGE_RECITATION',
]);

/**
 * What an answer used, or nothing when it doesn't say what it read and drew,
 * so that it counts at its most. A model that didn't think leaves out its
 * thoughts.
 */
const usageOf = ({ usageMetadata: used }: Answer): Usage | undefined =>
  used?.promptTokenCount === undefined ||
  used.candidatesTokenCount === undefined
    ? undefined
    : {
        inputTokens: used.promptTokenCount,
        outputTokens: used.candidatesTokenCount,
        thinkingTokens: used.thoughtsTokenCount ?? 0,
      };

const requestBody = (
  picture: Uint8Array,
  prompt: string,
  size: Size,
  level: string,
) => ({
  contents: [
    {
      role: 'user',
      parts: [
        {
          inlineData: {
            mimeType: 'image/jpeg',
            data: Buffer.from(picture).toString('base64'),
          },
          // The most detail Gemini looks at a picture with.
          mediaResolution: { level: 'MEDIA_RESOLUTION_ULTRA_HIGH' },
        },
        { text: prompt },
      ],
    },
  ],
  generationConfig: {
    responseModalities: ['IMAGE'],
    imageConfig: {
      aspectRatio: shapeOf(size),
      imageSize: sizeNameOf(size),
      imageOutputOptions: { mimeType: 'image/png' },
    },
    thinkingConfig: { thinkingLevel: level },
  },
});

/**
 * Gemini's image models on Vertex AI, which think as long as the level says
 * and make one version a request, in a size of their own that keepsake then
 * scales to the one asked for.
 */
export const vertexAsking = (model: string, name: Reached): Asking => ({
  perRequest: () => 1,
  request: ({ picture, prompt, size }) =>
    HttpClientRequest.post(
      `${name.access.endpoint ?? ''}/publishers/google/models/${name.model}:generateContent`,
    ).pipe(
      HttpClientRequest.setHeader('x-goog-api-key', name.access.apiKey),
      HttpClientRequest.bodyJsonUnsafe(
        requestBody(picture, prompt, size, name.level),
      ),
    ),
  read: (response, paid) =>
    Effect.gen(function* () {
      const answer = yield* response.json.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Answer)),
        Effect.mapError(unreadable(model, paid)),
      );
      yield* paid.settle(usageOf(answer));
      const [candidate] = answer.candidates ?? [];
      const images = (candidate?.content?.parts ?? []).flatMap(
        ({ inlineData }) => (inlineData === undefined ? [] : [inlineData.data]),
      );
      // Any reason to block the prompt, such as Model Armor's, refuses it.
      const blocked = answer.promptFeedback?.blockReason;
      const reason = blocked ?? candidate?.finishReason ?? '';
      if (
        images.length === 0 &&
        (blocked !== undefined || refusals.has(reason))
      ) {
        return yield* new PhotoRefused({
          message: `${model} refused the photo (${reason}).`,
        });
      }
      return images;
    }),
  problem: (response) =>
    Effect.gen(function* () {
      const body = yield* response.json.pipe(Effect.orElseSucceed(() => null));
      const problem = yield* Schema.decodeUnknownEffect(Problem)(body).pipe(
        Effect.map(({ error }) => error.message ?? null),
        Effect.orElseSucceed(() => null),
      );
      const message = `${model} answered ${response.status}: ${problem ?? 'no reason given'}`;
      return yield* isPassing(response.status)
        ? new TryLater({ message })
        : new ModelFailed({ message });
    }),
});
