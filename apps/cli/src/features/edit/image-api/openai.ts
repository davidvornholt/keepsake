// biome-ignore-all lint/style/useNamingConvention: the API's names for what it answers
import { Effect, Schema } from 'effect';
import { HttpClientRequest, type HttpClientResponse } from 'effect/http';
import {
  ModelFailed,
  PhotoRefused,
  TryLater,
} from '../../../shared/errors/errors.ts';
import { openAiUrl } from '../../../shared/models.ts';
import type { Usage } from '../../../shared/prices.ts';
import type { Paid } from '../../../shared/spending.ts';
import {
  type Asking,
  badRequest,
  isPassing,
  type Reached,
  unreadable,
} from './asking.ts';

const Images = Schema.Struct({
  data: Schema.Array(Schema.Struct({ b64_json: Schema.Uint8ArrayFromBase64 })),
  usage: Schema.optionalKey(
    Schema.Struct({
      input_tokens: Schema.Int,
      output_tokens: Schema.Int,
    }),
  ),
});
type Images = typeof Images.Type;

const Problem = Schema.Struct({
  error: Schema.Struct({
    code: Schema.optionalKey(Schema.NullOr(Schema.String)),
    message: Schema.optionalKey(Schema.NullOr(Schema.String)),
  }),
});

const refusalCodes = new Set([
  'moderation_blocked',
  'content_policy_violation',
  'content_filter',
]);

const usageOf = ({ usage }: Images): Usage | undefined =>
  usage === undefined
    ? undefined
    : { inputTokens: usage.input_tokens, outputTokens: usage.output_tokens };

/**
 * Reads the images of a successful answer, and counts what it cost. One that
 * breaks off or can't be read may have been paid for all the same, so it
 * stays counted at the most, and isn't asked for again.
 */
const readImages = (
  model: string,
  response: HttpClientResponse.HttpClientResponse,
  paid: Paid,
) =>
  response.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Images)),
    Effect.mapError(unreadable(model, paid)),
    Effect.tap((images) => paid.settle(usageOf(images))),
    Effect.map(({ data }) => data.map(({ b64_json: image }) => image)),
  );

/** Says what went wrong with an answer that isn't a success. */
const readProblem = (
  model: string,
  response: HttpClientResponse.HttpClientResponse,
) =>
  Effect.gen(function* () {
    const body = yield* response.json.pipe(Effect.orElseSucceed(() => null));
    const problem = yield* Schema.decodeUnknownEffect(Problem)(body).pipe(
      Effect.map(({ error }) => error),
      Effect.orElseSucceed(() => ({ code: null, message: null })),
    );
    const message = `${model} answered ${response.status}: ${problem.message ?? 'no reason given'}`;
    if (
      response.status === badRequest &&
      refusalCodes.has(problem.code ?? '')
    ) {
      return yield* new PhotoRefused({ message });
    }
    return yield* isPassing(response.status)
      ? new TryLater({ message })
      : new ModelFailed({ message });
  });

/**
 * OpenAI's API for images, also on Azure: all versions in one request, drawn
 * as carefully as the level says.
 */
export const openAiAsking = (
  model: string,
  name: Reached & { readonly provider: 'openai' | 'azure' },
): Asking => {
  const address = `${openAiUrl(name.provider, name.access)}/images/edits${
    name.provider === 'azure' ? '?api-version=preview' : ''
  }`;
  return {
    perRequest: (versions) => versions,
    request: ({ picture, prompt, size }, versions) => {
      const form = new FormData();
      form.append('model', name.model);
      form.append('prompt', prompt);
      form.append('n', String(versions));
      form.append('size', `${size.width}x${size.height}`);
      form.append('quality', name.level);
      form.append('output_format', 'png');
      form.append(
        'image[]',
        new Blob([picture], { type: 'image/jpeg' }),
        'photo.jpg',
      );
      return HttpClientRequest.post(address).pipe(
        HttpClientRequest.bearerToken(name.access.apiKey),
        HttpClientRequest.bodyFormData(form),
      );
    },
    read: (response, paid) => readImages(model, response, paid),
    problem: (response) => readProblem(model, response),
  };
};
