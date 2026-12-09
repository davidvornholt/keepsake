import { Effect, Schema } from 'effect';
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http';
import type { Access, Provider } from '../../shared/credentials.ts';
import {
  InvalidInput,
  ModelFailed,
  NotSignedIn,
} from '../../shared/errors/errors.ts';
import { openAiUrl } from '../../shared/models.ts';

const anthropicModels = 'https://api.anthropic.com/v1/models';

/** The image model a Vertex AI key is checked with, which costs nothing. */
const vertexModel = 'gemini-nano-banana-3';

const modelsRequest = (provider: Provider, access: Access) => {
  if (provider === 'vertex') {
    return HttpClientRequest.post(
      `${access.endpoint ?? ''}/publishers/google/models/${vertexModel}:countTokens`,
    ).pipe(
      HttpClientRequest.setHeader('x-goog-api-key', access.apiKey),
      HttpClientRequest.bodyJsonUnsafe({
        contents: [{ role: 'user', parts: [{ text: 'keepsake' }] }],
      }),
    );
  }
  if (provider === 'anthropic') {
    return HttpClientRequest.get(anthropicModels).pipe(
      HttpClientRequest.setHeaders({
        'x-api-key': access.apiKey,
        'anthropic-version': '2023-06-01',
      }),
    );
  }
  return HttpClientRequest.get(`${openAiUrl(provider, access)}/models`).pipe(
    HttpClientRequest.bearerToken(access.apiKey),
  );
};

const Models = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String })),
});

const okStatus = 200;
const badRequest = 400;
const unauthorized = 401;
const forbidden = 403;
const refusals = new Set([badRequest, unauthorized, forbidden]);

const hintFor = (provider: Provider) => {
  switch (provider) {
    case 'azure':
      return ', and that it belongs to the resource at --endpoint';
    case 'vertex':
      return ', that it belongs to the project at --project, and that its service account may use Vertex AI';
    default:
      return '';
  }
};

/** Checks with the provider that it accepts the key. */
export const checkAccess = Effect.fn('checkAccess')(function* (
  provider: Provider,
  access: Access,
) {
  const client = yield* HttpClient.HttpClient;
  const failed = (message: string) =>
    new ModelFailed({ message: `${provider}: ${message}` });
  const response = yield* client
    .execute(modelsRequest(provider, access))
    .pipe(Effect.mapError((error) => failed(error.message)));
  if (refusals.has(response.status)) {
    return yield* new NotSignedIn({
      message: `${provider} does not accept this API key. Check that the whole key was pasted${hintFor(provider)}. The key stored before, if any, is unchanged.`,
    });
  }
  if (response.status !== okStatus) {
    return yield* failed(`answered ${response.status}.`);
  }
  // Vertex AI lists no models for a key, so it answers for the one it edits.
  if (provider === 'vertex') {
    return 1;
  }
  const { data } = yield* response.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Models)),
    Effect.mapError((error) => failed(error.message)),
  );
  return data.length;
}, Effect.provide(FetchHttpClient.layer));

const trailingSlashes = /\/+$/u;

/** The address of an Azure resource, without a path. */
export const azureEndpoint = Effect.fn('azureEndpoint')(function* (
  text: string,
) {
  const url = yield* Effect.try({
    try: () => new URL(text.trim()),
    catch: () =>
      new InvalidInput({
        message: `${JSON.stringify(text)} is not an address. Pass the endpoint of the Azure resource, such as https://example.openai.azure.com.`,
      }),
  });
  if (url.protocol !== 'https:') {
    return yield* new InvalidInput({
      message: 'The endpoint must start with https://.',
    });
  }
  return url.origin.replace(trailingSlashes, '');
});

const projectId = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/u;

/**
 * Where a Google Cloud project's models are on Vertex AI. Its image models
 * are served only from the global location.
 */
export const vertexEndpoint = Effect.fn('vertexEndpoint')(function* (
  project: string,
) {
  const id = project.trim();
  if (!projectId.test(id)) {
    return yield* new InvalidInput({
      message: `${JSON.stringify(project)} is not a Google Cloud project ID. Pass the ID, such as my-project-123456, not its name or number.`,
    });
  }
  return `https://aiplatform.googleapis.com/v1/projects/${id}/locations/global`;
});
