import { isSubscription } from './subscriptions/subscriptions.ts';

/** Dollars for a million tokens. */
type Price = {
  readonly input: number;
  readonly output: number;
  /** Thinking tokens, where they cost less than the output. */
  readonly thinking?: number;
  readonly most: {
    /** Tokens a picture takes at most, at the detail keepsake asks for. */
    readonly picture: number;
    /**
     * Tokens an answer gives at most. A vision model is sent this as its
     * limit; for an image model it is what one version of the largest size
     * keepsake asks for uses, which its API has no limit for.
     */
    readonly output: number;
    /** Thinking tokens one answer of an image model uses at most. */
    readonly thinking?: number;
  };
};

const million = 1_000_000;

// List prices in US dollars for a million tokens, by the model's name without
// its provider. A model that isn't here counts as free, so its tokens are
// shown instead, and so does every model of a subscription. Under a budget,
// only a subscription's model may be one that isn't here.
const prices: ReadonlyMap<string, Price> = new Map([
  // With `high` detail a picture takes at most 1445 tokens by tiles, or
  // 1536 patches times up to 2.46 for models that count patches.
  [
    'gpt-6.3-astra',
    { input: 8, output: 40, most: { picture: 6000, output: 6000 } },
  ],
  [
    'gpt-6-astra',
    { input: 10, output: 50, most: { picture: 6000, output: 6000 } },
  ],
  // Image tokens; the few text tokens of the prompt cost less. A version of
  // the largest square keepsake asks for, 2880 by 2880, takes 10,541 output
  // tokens on 2.5 and 2.6 alike, more than any other shape.
  ...[
    'gpt-image-2.6-sunburst',
    'gpt-image-2.6-flare',
    'gpt-image-2.5-sunburst',
    'gpt-image-2.5-flare',
  ].map(
    (model) =>
      [
        model,
        { input: 8, output: 30, most: { picture: 6000, output: 11_000 } },
      ] as const,
  ),
  // A picture is sent at its highest resolution, 2240 tokens. A 4K image,
  // the largest keepsake asks for, is 3780 tokens. Thinking at `high` took
  // under 3000 tokens in tries, but may go on to the 65,536 tokens a model
  // can answer with at all.
  [
    'gemini-nano-banana-3',
    {
      input: 1.5,
      output: 30,
      thinking: 7.5,
      most: { picture: 2240, output: 3780, thinking: 65_536 },
    },
  ],
]);

/** What a request sends, which is known before it is sent. */
export type RequestSize = {
  /** Bytes of text, which no token is shorter than. */
  readonly text: number;
  readonly pictures: number;
  /** How many versions an image model makes, or 1. */
  readonly versions: number;
};

/** Tokens for the messages' frame and the shape of the answer. */
const framing = 4000;

const encoder = new TextEncoder();

/** The bytes of a text, which bound its tokens. */
export const bytesOf = (text: string) => encoder.encode(text).length;

/** What a request used, as its answer says. */
export type Usage = {
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** Where the model counts them apart from the output. */
  readonly thinkingTokens?: number;
};

const isFree = (model: string) =>
  isSubscription(model.slice(0, model.indexOf('/')));

/** The model's name without its provider, and without the level it works at. */
const bareName = (model: string) =>
  model.slice(model.indexOf('/') + 1).split('@', 1)[0] ?? '';

const priceOf = (model: string): Price | undefined =>
  isFree(model) ? undefined : prices.get(bareName(model));

const dollarsFor = (
  price: Price,
  { inputTokens, outputTokens, thinkingTokens = 0 }: Usage,
) =>
  (inputTokens * price.input +
    outputTokens * price.output +
    thinkingTokens * (price.thinking ?? price.output)) /
  million;

/**
 * The most a request can cost: 0 on a subscription, and undefined when
 * keepsake doesn't know the price.
 */
export const mostCostOf = (
  model: string,
  { text, pictures, versions }: RequestSize,
): number | undefined => {
  if (isFree(model)) {
    return 0;
  }
  const price = priceOf(model);
  return price === undefined
    ? undefined
    : dollarsFor(price, {
        inputTokens: framing + text + pictures * price.most.picture,
        outputTokens: price.most.output * versions,
        thinkingTokens: (price.most.thinking ?? 0) * versions,
      });
};

/** What a request cost, as far as keepsake knows the price. */
export const costOf = (model: string, used: Usage): number => {
  const price = priceOf(model);
  return price === undefined ? 0 : dollarsFor(price, used);
};

/** The output tokens to allow a paid vision model, if it has a price. */
export const outputLimitOf = (model: string): number | undefined =>
  priceOf(model)?.most.output;

/** Whether keepsake knows what a model costs, or it costs nothing. */
export const isPriced = (model: string) =>
  mostCostOf(model, { text: 0, pictures: 0, versions: 1 }) !== undefined;
