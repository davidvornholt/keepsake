import type { Effect } from 'effect';
import type { HttpClientRequest, HttpClientResponse } from 'effect/http';
import type { Access } from '../../../shared/credentials.ts';
import {
  ModelFailed,
  type PhotoRefused,
  type StoreFailed,
  type TryLater,
} from '../../../shared/errors/errors.ts';
import type { Size } from '../../../shared/pictures.ts';
import type { Paid } from '../../../shared/spending.ts';

export type ImageEdit = {
  /** The photo to edit, as a JPEG. */
  readonly picture: Uint8Array<ArrayBuffer>;
  readonly prompt: string;
  readonly size: Size;
  readonly versions: number;
};

/** An image model as it is reached: its provider, key and level. */
export type Reached = {
  readonly provider: 'openai' | 'azure' | 'vertex';
  /** The provider's name for it, without the level. */
  readonly model: string;
  readonly level: string;
  readonly access: Access;
};

/** How one request asks a provider for versions and reads its answer. */
export type Asking = {
  /** How many versions one request can make. */
  readonly perRequest: (versions: number) => number;
  readonly request: (
    edit: ImageEdit,
    versions: number,
  ) => HttpClientRequest.HttpClientRequest;
  /** The versions of a successful answer, with what it cost settled. */
  readonly read: (
    response: HttpClientResponse.HttpClientResponse,
    paid: Paid,
  ) => Effect.Effect<
    ReadonlyArray<Uint8Array>,
    ModelFailed | PhotoRefused | StoreFailed
  >;
  readonly problem: (
    response: HttpClientResponse.HttpClientResponse,
  ) => Effect.Effect<never, ModelFailed | PhotoRefused | TryLater>;
};

export const badRequest = 400;
export const tooManyRequests = 429;
export const firstServerError = 500;

/** Whether a provider is busy or broken for now, so asking again may help. */
export const isPassing = (status: number) =>
  status === tooManyRequests || status >= firstServerError;

/** An answer that couldn't be read, which is counted as paid for. */
export const unreadable =
  (model: string, paid: Paid) => (error: { readonly message: string }) =>
    new ModelFailed({
      message: `${model} answered, but its answer couldn't be read (${error.message}). It may have cost up to $${paid.most.toFixed(2)}, which is counted as spent, so keepsake didn't ask again.`,
    });
