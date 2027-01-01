import { Schema } from 'effect';

/** What was asked of a model: the name of the answer, and the pieces. */
export type Asked = {
  readonly name: AnswerName;
  readonly model: string;
  /** Where it was asked, such as the provider's host. */
  readonly host: string;
  readonly texts: ReadonlyArray<string>;
  readonly images: number;
  /** The most output tokens the answer may use, if any. */
  readonly outputLimit?: number;
};

/** An edit that was asked of the image model. */
export type AskedEdit = {
  /** The model asked, by the provider's name for it. */
  readonly model: string;
  readonly prompt: string;
  /** The size asked for, or on Vertex AI the shape and the size's name. */
  readonly size: string;
  /** How carefully OpenAI's model draws, or how long Gemini thinks. */
  readonly level: string;
  /** The photo it was given. */
  readonly picture: Uint8Array;
};

const box = { left: 0.3, top: 0.3, right: 0.6, bottom: 0.6 };

export const verdictAnswer = {
  ranking: [{ frame: 1, focus: box }],
  score: 8,
  subject: 'bird',
  description: 'A heron stands in shallow water.',
  reason: 'It looks at the camera.',
};

export const assessment = (version: number, overrides: object = {}) => ({
  version,
  sameMoment: true,
  samePlace: true,
  peopleUnchanged: true,
  textUnchanged: true,
  withoutErrors: true,
  looksLikeAPhoto: true,
  betterThanOriginal: true,
  beauty: 7,
  notes: `Version ${version} is good.`,
  ...overrides,
});

/** What the fake models answer unless a test says otherwise. */
export const usualAnswers = {
  judgement: verdictAnswer,
  shortlist: { best: [1] },
  check: {
    ranking: [1],
    score: 8,
    description: 'A heron stands in shallow water.',
    reason: 'Still sharp.',
    further: [],
  },
  album: { leaveOut: [] },
  motifs: { motifs: [] },
  motif: { keep: [], repeats: [] },
  reasons: { reasons: [] },
  ranking: { bestFirst: [] },
  description: { description: 'A heron takes off.' },
  crops: { subject: box, facing: 'neither', belongings: [], crops: [] },
  choice: { best: 1, reason: 'The whole frame is best.' },
  removals: { remove: [] },
  'not-possible': { notPossible: [] },
  places: {
    everywhere: true,
    bringsBack: false,
    notPossible: [],
    places: [],
  },
  choices: { places: [] },
  people: { people: [] },
  everyone: { everyone: [] },
  animals: { animals: [] },
  signs: { signs: [] },
  textures: { outlines: [] },
  'changed-signs': { changed: [], gone: [] },
  faults: { faults: [] },
  assessment: { assessments: [assessment(1), assessment(2)] },
};

/** What a model can be asked for. */
export type AnswerName = keyof typeof usualAnswers;

type Answer = object | ((asked: Asked) => object);

type ChatUsage = {
  readonly prompt_tokens: number;
  readonly completion_tokens: number;
};

const usualChatUsage: ChatUsage = {
  prompt_tokens: 10_000,
  completion_tokens: 1000,
};

/** What a question uses when the test wants questions to cost nothing. */
export const freeChatUsage: ChatUsage = {
  prompt_tokens: 0,
  completion_tokens: 0,
};

/** Stands in for Azure, so no test reaches a real model. */
export const fakeModels = {
  asked: [] as Array<Asked>,
  edits: [] as Array<AskedEdit>,
  /** Answers instead of the usual ones, by the name of the answer. */
  answers: {} as Partial<Record<AnswerName, Answer>>,
  /** Answers the image model's requests. */
  editAnswer: undefined as (() => Response | Promise<Response>) | undefined,
  /** Answers the requests to Anthropic's API, which has no usual answer. */
  anthropicAnswer: undefined as (() => Promise<Response>) | undefined,
  /** What a question uses, or nothing when the answer doesn't say. */
  chatUsage: usualChatUsage as ChatUsage | undefined,
  key: 'test-api-key',
};

export const resetModels = () => {
  fakeModels.asked = [];
  fakeModels.edits = [];
  fakeModels.answers = {};
  fakeModels.editAnswer = undefined;
  fakeModels.anthropicAnswer = undefined;
  fakeModels.chatUsage = usualChatUsage;
};

type ChatPart = { readonly type: string; readonly text?: string };
type ChatRequest = {
  readonly model: string;
  readonly messages: ReadonlyArray<{
    readonly role: string;
    readonly content: string | ReadonlyArray<ChatPart>;
  }>;
  readonly response_format: {
    readonly json_schema: { readonly name: AnswerName };
  };
  readonly max_completion_tokens?: number;
};

const chat = async (request: Request): Promise<Response> => {
  const body: ChatRequest = await request.json();
  const parts = body.messages.flatMap(({ role, content }) =>
    role === 'user' && typeof content !== 'string' ? content : [],
  );
  const asked: Asked = {
    name: body.response_format.json_schema.name,
    model: body.model,
    host: new URL(request.url).host,
    texts: parts.flatMap(({ text }) => (text === undefined ? [] : [text])),
    images: parts.filter(({ type }) => type === 'image_url').length,
    outputLimit: body.max_completion_tokens,
  };
  fakeModels.asked.push(asked);
  const chosen = fakeModels.answers[asked.name] ?? usualAnswers[asked.name];
  // An answer may come later, to hold one question back behind others.
  const answer = await (typeof chosen === 'function' ? chosen(asked) : chosen);
  if (answer instanceof Response) {
    return answer;
  }
  return Response.json({
    id: 'answer',
    object: 'chat.completion',
    created: 0,
    model: body.model,
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content: JSON.stringify(answer) },
        finish_reason: 'stop',
      },
    ],
    ...(fakeModels.chatUsage === undefined
      ? {}
      : {
          usage: {
            ...fakeModels.chatUsage,
            total_tokens:
              fakeModels.chatUsage.prompt_tokens +
              fakeModels.chatUsage.completion_tokens,
          },
        }),
  });
};

const images = async (request: Request): Promise<Response> => {
  const form = await request.formData();
  const picture = form.get('image[]');
  fakeModels.edits.push({
    model: String(form.get('model')),
    prompt: String(form.get('prompt')),
    size: String(form.get('size')),
    level: String(form.get('quality')),
    picture: new Uint8Array(
      picture instanceof Blob ? await picture.arrayBuffer() : [],
    ),
  });
  if (fakeModels.editAnswer !== undefined) {
    return fakeModels.editAnswer();
  }
  const count = Number(form.get('n'));
  // A version says the size it was drawn at, as ImageMagick would find it.
  const [width, height] = String(form.get('size')).split('x').map(Number);
  const version =
    width === undefined || height === undefined
      ? 'a png'
      : `a png#size=${width} ${height}`;
  return Response.json({
    data: Array.from({ length: count }, () => ({ b64_json: btoa(version) })),
    usage: { input_tokens: 1500, output_tokens: 14_000 },
  });
};

const VertexEdit = Schema.Struct({
  contents: Schema.Tuple([
    Schema.Struct({
      parts: Schema.Tuple([
        Schema.Struct({
          inlineData: Schema.Struct({ data: Schema.Uint8ArrayFromBase64 }),
        }),
        Schema.Struct({ text: Schema.String }),
      ]),
    }),
  ]),
  generationConfig: Schema.Struct({
    imageConfig: Schema.Struct({
      aspectRatio: Schema.String,
      imageSize: Schema.String,
    }),
    thinkingConfig: Schema.Struct({ thinkingLevel: Schema.String }),
  }),
});

/** What Gemini's usual answer uses: a 4K image, after some thought. */
const vertexUsage = {
  promptTokenCount: 2300,
  candidatesTokenCount: 3780,
  thoughtsTokenCount: 2000,
};

/** An answer of Gemini on Vertex AI with one image of these bytes. */
export const vertexAnswer = (
  bytes = 'a png',
  usageMetadata: object = vertexUsage,
) =>
  Response.json({
    candidates: [
      {
        content: { parts: [{ inlineData: { data: btoa(bytes) } }] },
        finishReason: 'STOP',
      },
    ],
    usageMetadata,
  });

/** Gemini's image models on Vertex AI, which make one version a request. */
const vertexImages = async (request: Request, model: string) => {
  const body = Schema.decodeUnknownSync(VertexEdit)(await request.json());
  const [{ parts }] = body.contents;
  const { imageConfig, thinkingConfig } = body.generationConfig;
  fakeModels.edits.push({
    model,
    prompt: parts[1].text,
    size: `${imageConfig.aspectRatio} ${imageConfig.imageSize}`,
    level: thinkingConfig.thinkingLevel,
    picture: parts[0].inlineData.data,
  });
  return fakeModels.editAnswer === undefined
    ? vertexAnswer()
    : fakeModels.editAnswer();
};

const vertexPath =
  /\/publishers\/google\/models\/(?<model>[^/:]+):(?<method>generateContent|countTokens)$/u;

const unauthorized = 401;
const notFound = 404;

const answerTo = (request: Request): Promise<Response> | Response => {
  const { pathname } = new URL(request.url);
  // Anthropic's API takes its key in a header of its own.
  if (pathname.endsWith('/messages') && fakeModels.anthropicAnswer) {
    return request.headers.get('x-api-key') === fakeModels.key
      ? fakeModels.anthropicAnswer()
      : Response.json({ error: {} }, { status: unauthorized });
  }
  const vertex = vertexPath.exec(pathname)?.groups;
  if (vertex !== undefined) {
    if (request.headers.get('x-goog-api-key') !== fakeModels.key) {
      return Response.json({ error: {} }, { status: unauthorized });
    }
    return vertex.method === 'countTokens'
      ? Response.json({ totalTokens: 1 })
      : vertexImages(request, vertex.model ?? '');
  }
  if (request.headers.get('authorization') !== `Bearer ${fakeModels.key}`) {
    return Response.json({ error: {} }, { status: unauthorized });
  }
  if (pathname.endsWith('/chat/completions')) {
    return chat(request);
  }
  if (pathname.endsWith('/images/edits')) {
    return images(request);
  }
  if (pathname.endsWith('/models')) {
    return Response.json({ data: [{ id: 'gpt-6-astra' }] });
  }
  return new Response(null, { status: notFound });
};

export const fakeFetch = (async (
  input: RequestInfo | URL,
  init?: RequestInit,
) => await answerTo(new Request(input, init))) as typeof globalThis.fetch;
