import { describe, expect, it } from 'bun:test';
import {
  ModelFailed,
  OverBudget,
  StoreFailed,
} from '../../shared/errors/errors.ts';
import { stopOf } from './image-model.ts';

const overBudget = new OverBudget({ message: 'over budget' });
const storeFailed = new StoreFailed({ message: 'disk full' });
const modelFailed = new ModelFailed({ message: 'unreadable' });

describe('what stops an edit whose requests failed', () => {
  it('is a file that couldn’t be written, before running out of money', () => {
    expect(stopOf([overBudget, storeFailed], 1)).toBe(storeFailed);
  });

  it('is running out of money, although a version was made', () => {
    expect(stopOf([modelFailed, overBudget], 1)).toBe(overBudget);
  });

  it('is nothing when a version was made despite the model', () => {
    expect(stopOf([modelFailed], 1)).toBeUndefined();
  });

  it('is any failure when nothing was made', () => {
    expect(stopOf([modelFailed], 0)).toBe(modelFailed);
  });
});
