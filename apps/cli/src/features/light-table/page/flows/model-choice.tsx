import { dollarsOf } from '../data/format.ts';
import type { Editor } from './ledger.ts';

type Props = {
  readonly editors: ReadonlyArray<Editor>;
  readonly selected: Editor | null;
  readonly disabled: boolean;
  readonly choose: (model: Editor['model']) => void;
};

export const ModelChoice = ({ editors, selected, disabled, choose }: Props) =>
  editors.length === 0 ? (
    <p className="pb-5 text-print">
      To edit photos, sign in with{' '}
      <code>keepsake login vertex --project &lt;project ID&gt;</code> or{' '}
      <code>keepsake login openai</code> on the server, then reload this page.
    </p>
  ) : (
    <fieldset className="pb-5" disabled={disabled}>
      <legend className="type-label pb-2 text-lamp">Image model</legend>
      <div className="divide-y divide-raised">
        {editors.map(({ model, title, description, perEdit }) => (
          <label
            className="flex min-h-10 cursor-pointer items-start gap-3 py-2"
            key={model}
          >
            <input
              checked={model === selected?.model}
              className="mt-[3px] size-4 shrink-0 accent-lamp"
              name="image-model"
              onChange={() => choose(model)}
              type="radio"
              value={model}
            />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-lamp">{title}</span>
                <span className="type-edge tabular text-quiet">
                  About {dollarsOf(perEdit)} per photo
                </span>
              </span>
              <span className="block text-quiet">{description}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
