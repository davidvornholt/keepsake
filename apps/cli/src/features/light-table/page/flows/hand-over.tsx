import { X } from 'lucide-react';
import { type RefObject, useEffect, useId, useRef, useState } from 'react';
import type { Place } from '../app/route.ts';
import { go, goBack } from '../app/router.ts';
import { useShootContext } from '../app/shoot-context.ts';
import { walkPastDecision } from '../app/walk.ts';
import type { Index } from '../data/derive.ts';
import { count } from '../data/format.ts';
import { drawingTime } from '../marks/wax.ts';
import type { Engine } from '../sheet/engine.ts';
import { iconButton, pencilButton } from '../ui/classes.ts';
import { Key } from '../ui/controls.tsx';
import { type Keys, useKeys } from '../ui/keys.ts';
import { prefersReducedMotion } from '../ui/theme.ts';
import { useLingering } from '../ui/use-lingering.ts';
import { useTitle } from '../ui/use-title.ts';
import { CarryingStatus } from './carrying-status.tsx';
import { HandOverFoot } from './hand-over-foot.tsx';
import { LedgerRow } from './ledger-row.tsx';
import { type Editor, type Ledger, ledgerOf, staggerOf } from './ledger.ts';
import { ModelChoice } from './model-choice.tsx';
import { useFlip } from './use-flip.ts';
import { useLights } from './use-lights.ts';

// The marks to carry out, as a sheet laid over the table: gone over, handed
// over, and followed while keepsake works. Nothing here changes a photo.

const iconSize = 20;
/** How bright the table stays under the list. */
const lights = 0.16;
/** The blue pencil goes down the list in about this time, in milliseconds. */
const wholeTime = 900;
const slowest = 90;
/** How long the rings are looked at before the list moves on. */
const pause = 320;

type Going = {
  readonly ids: ReadonlySet<string>;
  readonly since: number;
  readonly stagger: number;
};

/** The chosen photos that ordering the album is about. */
const pickedOf = ({ shoot }: Index): ReadonlyArray<string> =>
  shoot.photos
    .filter(({ standing }) => standing.kind === 'picked')
    .map(({ id }) => id);

type Choice = { readonly model: Editor['model'] | undefined };

/**
 * The model chosen for each shoot, kept like the place in the list. Each
 * choice is an object of its own, so a hand-over can tell whether the owner
 * chose again while it went.
 */
const chosenIn = new Map<string, Choice>();

/** The marks, and handing them over while the blue pencil goes around each. */
const useLedger = (shoot: string) => {
  const { index, store } = useShootContext();
  const [going, setGoing] = useState<Going | null>(null);
  const [handed, setHanded] = useState<number | null>(null);
  const [chosen, setChosen] = useState<Editor['model'] | undefined>(
    chosenIn.get(shoot)?.model ?? index.shoot.editors[0]?.model,
  );
  const choose = (model: Editor['model'] | undefined) => {
    chosenIn.set(shoot, { model });
    setChosen(model);
  };
  // A kept choice the server no longer offers falls back to the first model.
  const editor =
    index.shoot.editors.find(({ model }) => model === chosen) ??
    index.shoot.editors[0] ??
    null;
  // The marks that are going stay where they are until the pencil is done.
  const ledger = ledgerOf(index, going?.ids, editor);
  const marks = ledger.open.length;
  return {
    ledger,
    choose,
    going,
    handed,
    start: () => {
      if (
        ledger.blocked ||
        going !== null ||
        (marks === 0 && !ledger.ordersAlbum)
      ) {
        return;
      }
      const isStill = prefersReducedMotion();
      const stagger = isStill ? 0 : staggerOf(marks, wholeTime, slowest);
      const drawn = isStill ? 0 : stagger * (marks - 1) + drawingTime + pause;
      setGoing({
        ids: new Set(ledger.open.map(({ mark }) => mark.id)),
        since: performance.now(),
        stagger,
      });
      const choice = chosenIn.get(shoot);
      Promise.all([
        store.handOver({
          imageModel: ledger.edits === 0 ? null : (editor?.model ?? null),
          dollars: ledger.limit,
          marks: ledger.open.map(({ mark }) => mark.id),
          album: ledger.ordersAlbum ? pickedOf(index) : null,
        }),
        new Promise((done) => setTimeout(done, drawn)),
      ])
        .then(([many]) => {
          setGoing(null);
          setHanded(many);
          // The next hand-over starts with the first model again, unless
          // the owner left and chose another one meanwhile.
          if (many !== null && chosenIn.get(shoot) === choice) {
            choose(index.shoot.editors[0]?.model);
          }
        })
        .catch(() => setGoing(null));
    },
  };
};

/** A mark with its key, where there is a keyboard. */
const Named = ({
  says,
  letter,
}: {
  readonly says: string;
  readonly letter: string;
}) => (
  <>
    {says}
    <span className="hidden [@media(pointer:fine)]:inline">
      {' '}
      <Key>{letter}</Key>
    </span>
  </>
);

const titleOf = (ledger: Ledger, isOrdered: boolean): string => {
  if (ledger.ordersAlbum && ledger.isFirst) {
    return 'Order the album';
  }
  if (ledger.open.length > 0 || ledger.ordersAlbum) {
    return 'Hand over';
  }
  if (isOrdered) {
    return ledger.isFirst ? 'The album is ordered' : 'Handed over';
  }
  return ledger.waiting.length > 0 ? 'Handed over' : 'Nothing to hand over';
};

/** What keepsake does with so many chosen photos, and what that costs. */
const workOf = (ledger: Ledger, chosen: number): string => {
  const into = ledger.isFirst ? 'a new album in Immich' : 'the album';
  const them = chosen === 1 ? 'it' : 'them';
  const owed = ledger.isFirst ? ledger.edits : ledger.firstEdits;
  if (owed === 0) {
    return `${chosen === 1 ? 'It is' : 'They are'} edited already, so keepsake only puts ${them} into ${into}, which costs nothing.`;
  }
  const all = chosen === 1 ? 'it' : 'each one';
  const which =
    owed >= chosen
      ? all
      : `the ${count(owed, 'photo')} that ${owed === 1 ? 'isn’t' : 'aren’t'} edited yet`;
  return `Keepsake edits ${which} and puts ${them} into ${into}.`;
};

/** What ordering the album leads to, said before it costs anything. */
const Order = ({ ledger }: { readonly ledger: Ledger }) => {
  const chosen = ledger.picked;
  return (
    <div className="text-print max-w-[36rem] pb-5">
      <p>
        {count(chosen, 'photo')} {chosen === 1 ? 'is' : 'are'} chosen
        {ledger.isFirst ? '' : ' and not in the album yet'}.{' '}
        {workOf(ledger, chosen)}
      </p>
      <p className="text-quiet mt-2">
        Nothing is edited and nothing is spent until you press the button below,
        and never more than it says.
        {ledger.isFirst
          ? ' The photos that weren’t chosen stay where they are; you can put one in later.'
          : ''}
      </p>
    </div>
  );
};

const Lists = ({
  ledger,
  going,
}: {
  readonly ledger: Ledger;
  readonly going: Going | null;
}) => {
  const { state } = useShootContext();
  const workedOn = new Set(state.activity?.photos ?? []);
  const both = ledger.open.length > 0 && ledger.waiting.length > 0;
  return (
    <>
      {ledger.open.length === 0 ? null : (
        <section aria-label="To hand over">
          {both || ledger.ordersAlbum ? (
            <h2 className="type-edge text-quiet pt-1 pb-2">
              {ledger.ordersAlbum
                ? 'Your wishes for the edits'
                : 'To hand over'}
            </h2>
          ) : null}
          <ul>
            {ledger.open.map((line, at) => (
              <LedgerRow
                going={
                  going?.ids.has(line.mark.id)
                    ? { since: going.since + at * going.stagger }
                    : null
                }
                perEdit={ledger.editor?.perEdit}
                isOpen={true}
                isWorkedOn={false}
                key={line.mark.id}
                line={line}
              />
            ))}
          </ul>
        </section>
      )}
      {ledger.waiting.length === 0 ? null : (
        <section aria-label="Handed over">
          {both ? (
            <h2 className="type-edge text-pencil-blue pt-6 pb-2">
              Handed over
            </h2>
          ) : null}
          <ul>
            {ledger.waiting.map((line) => (
              <LedgerRow
                going={null}
                isOpen={false}
                isWorkedOn={workedOn.has(line.photo.id)}
                key={line.mark.id}
                line={line}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
};

/** What there is besides the list: what is new to look at. */
const Notes = ({
  ledger,
  sheet,
}: {
  readonly ledger: Ledger;
  readonly sheet: Place;
}) =>
  ledger.news > 0 ? (
    <div className="pt-5 pb-2">
      <button
        className={pencilButton}
        onClick={() => go({ ...sheet, screen: 'news' }, 'replace')}
        type="button"
      >
        Look at {count(ledger.news, 'new thing')}
      </button>
    </div>
  ) : null;

const scrolledTo = new Map<string, number>();

/** Keeps the place in the list for when the owner comes back from a photo. */
const useScrollKept = (
  listRef: RefObject<HTMLDivElement | null>,
  key: string,
) => {
  useEffect(() => {
    const list = listRef.current;
    if (list === null) {
      return;
    }
    list.scrollTop = scrolledTo.get(key) ?? 0;
    return () => {
      scrolledTo.set(key, list.scrollTop);
    };
  }, [listRef, key]);
};

/** How long the sheet takes to leave, in milliseconds, as in its classes. */
const leaves = 220;
const noKeys: Keys = [];

type Props = {
  readonly sheet: Place;
  readonly engineRef: RefObject<Engine | null>;
  /** Shown on a walk through all the albums, which goes on when it closes. */
  readonly isAcross: boolean;
};

const Sheet = ({
  sheet,
  engineRef,
  isAcross,
  isLeaving,
}: Props & {
  /** True once the owner has left, while the sheet goes away. */
  readonly isLeaving: boolean;
}) => {
  const { index, store } = useShootContext();
  const handing = useLedger(sheet.shoot);
  const { ledger } = handing;
  const titleId = useId();
  const viewRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [isShown, setIsShown] = useState(false);
  const close = () =>
    isAcross ? walkPastDecision(sheet.shoot) : goBack(sheet);
  useLights(engineRef, isLeaving ? null : lights);
  useFlip(listRef);
  useScrollKept(listRef, sheet.shoot);
  const title = titleOf(ledger, index.shoot.ordered !== null);
  useTitle(title, index.shoot.title);

  useEffect(() => {
    const shown = requestAnimationFrame(() => setIsShown(true));
    return () => cancelAnimationFrame(shown);
  }, []);

  // The sheet takes the focus when it comes, and when the owner comes back
  // from a photo before it was gone.
  useEffect(() => {
    if (!isLeaving) {
      viewRef.current?.focus({ preventScroll: true });
    }
  }, [isLeaving]);

  const undo = () => {
    store.undo().catch(() => undefined);
  };
  // On its way out the sheet leaves the keys to the table.
  const keys: Keys = isLeaving
    ? noKeys
    : [
        ['Enter', handing.start],
        ['Escape', close],
        ['u', undo],
        ['ctrl+z', undo],
      ];
  // The only inputs here are model choices, so their focus keeps the shortcuts.
  useKeys(keys, keys);

  return (
    <section
      aria-labelledby={titleId}
      className="absolute inset-0 z-30 flex justify-center transition-[opacity,transform] duration-300 ease-out outline-none data-[leaving=true]:pointer-events-none data-[leaving=true]:duration-[220ms] data-[shown=false]:translate-y-5 data-[shown=false]:opacity-0 motion-reduce:translate-y-0 motion-reduce:transition-none sm:py-4"
      data-leaving={isLeaving}
      data-shown={isShown && !isLeaving}
      inert={isLeaving}
      ref={viewRef}
      tabIndex={-1}
    >
      <div className="bg-sheet flex max-h-full w-full max-w-[46rem] flex-col self-start shadow-[0_18px_60px_var(--color-shade)] max-sm:min-h-full">
        <header className="flex shrink-0 items-start gap-2 px-3 pt-3 pb-4 sm:px-5">
          <div className="min-w-0 flex-1 pt-1.5 pl-2">
            <h1 className="type-name text-lamp text-[1.375rem]" id={titleId}>
              {title}
            </h1>
            <div aria-live="polite" className="mt-3 empty:hidden">
              <CarryingStatus />
            </div>
          </div>
          <button
            aria-keyshortcuts="Escape"
            aria-label="Back to the table"
            className={iconButton}
            onClick={close}
            title="Back to the table"
            type="button"
          >
            <X aria-hidden="true" size={iconSize} />
          </button>
        </header>
        <div
          className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 sm:px-7"
          ref={listRef}
        >
          {ledger.ordersAlbum ? <Order ledger={ledger} /> : null}
          {ledger.edits > 0 ? (
            <ModelChoice
              editors={index.shoot.editors}
              selected={ledger.editor}
              disabled={handing.going !== null}
              choose={handing.choose}
            />
          ) : null}
          <Lists going={handing.going} ledger={ledger} />
          {ledger.open.length + ledger.waiting.length === 0 &&
          !ledger.ordersAlbum &&
          index.shoot.ordered === null ? (
            <p className="text-print max-w-[36rem]">
              No photo carries a mark. Mark what should change with{' '}
              <Named letter="C" says="Change" />, and keepsake edits it.{' '}
              <span className="text-quiet">
                <Named letter="X" says="Take out" />,{' '}
                <Named letter="P" says="Put in" /> and{' '}
                <Named letter="S" says="Use this one instead" /> happen at once
                and cost nothing.
              </span>
            </p>
          ) : null}
          <Notes ledger={ledger} sheet={sheet} />
        </div>
        <HandOverFoot
          handed={handing.handed}
          isGoing={handing.going !== null}
          ledger={ledger}
          onClose={close}
          onHandOver={handing.start}
        />
      </div>
    </section>
  );
};

/** The sheet with the marks, for as long as it is wanted and while it leaves. */
export const HandOver = ({
  isWanted,
  ...props
}: Props & { readonly isWanted: boolean }) => {
  const { isThere, isLeaving } = useLingering(isWanted, leaves);
  return isThere ? <Sheet isLeaving={isLeaving} {...props} /> : null;
};
