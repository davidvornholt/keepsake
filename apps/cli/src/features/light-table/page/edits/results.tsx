import type { EditResults } from '../../contract.ts';

// What the answers say about each shoot, once every photo is answered.

const hundred = 100;

const percent = (share: number | null) =>
  share === null ? '–' : `${Math.round(share * hundred)} %`;

const dollars = (amount: number | null) =>
  amount === null ? '–' : `$${amount.toFixed(2)}`;

const cell = 'whitespace-nowrap px-3 py-2 text-right tabular';

export const Results = ({ results }: { readonly results: EditResults }) => (
  <section
    aria-label="What your answers say"
    className="flex max-w-full flex-col gap-3 overflow-x-auto"
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a phone scrolls the table sideways, and the arrow keys can do that only once the keyboard is on it
    tabIndex={0}
  >
    <table className="text-[0.9375rem] text-print">
      <caption className="type-edge pb-2 text-left text-quiet">
        No edit beat the camera for {results.cameraBest} of {results.answered}{' '}
        photos.
      </caption>
      <thead className="type-edge text-quiet">
        <tr>
          <th className="px-3 py-2 text-left" scope="col">
            Model
          </th>
          <th className={cell} scope="col">
            You’d keep
          </th>
          <th className={cell} scope="col">
            Best
          </th>
          <th className={cell} scope="col">
            Per edit
          </th>
          <th className={cell} scope="col">
            Per kept edit
          </th>
          <th className={cell} scope="col">
            Agrees with the review
          </th>
        </tr>
      </thead>
      <tbody>
        {results.shoots.map((shoot) => (
          <tr className="border-rule border-t" key={shoot.shoot}>
            <th className="px-3 py-2 text-left font-normal" scope="row">
              <span className="block text-lamp">{shoot.model}</span>
              <span className="type-edge block text-quiet">{shoot.shoot}</span>
            </th>
            <td className={cell}>
              {shoot.kept} of {results.answered}
            </td>
            <td className={cell}>
              {shoot.best} of {results.answered}
            </td>
            <td className={cell}>{dollars(shoot.dollarsPerEdit)}</td>
            <td className={cell}>{dollars(shoot.dollarsPerKeptEdit)}</td>
            <td className={cell}>{percent(shoot.agreedWithReview)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  </section>
);
