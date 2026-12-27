import { afterEach, beforeEach, describe, expect, it, spyOn } from 'bun:test';
import { writeFile } from 'node:fs/promises';
import {
  credentialsPath,
  pickLisbon,
  setUp,
  shootFile,
  tearDown,
} from './command-fixtures.ts';
import { eventually, shootOf, whileServing } from './light-table-fixtures.ts';

// Why the page goes on without something, which its service's log keeps.

beforeEach(() => setUp(spyOn));
afterEach(tearDown);

/** The problems told on stderr about a thing, which the console writes. */
const toldAbout = (about: string): ReadonlyArray<string> =>
  // `setUp` already watches the console, so this is that same watch.
  spyOn(console, 'error')
    .mock.calls.map(([line]) => JSON.parse(String(line)).problem)
    .filter((problem) => problem?.about === about)
    .map(({ message }) => message);

const shootsOf = async (address: string) =>
  (await fetch(`${address}/api/shoots`)).json();

const damaged = '{"half":';

/** Long enough for a waiting choice to be tried several times. */
const severalTries = 400;

describe('a file the page can’t read', () => {
  it('is told once when it is a shoot’s, which the list leaves out', async () => {
    await pickLisbon();
    await writeFile(shootFile('shoot.json'), damaged);
    await whileServing(async (address) => {
      await shootsOf(address);
      await shootsOf(address);
    });
    expect(toldAbout('shoot lisbon')).toEqual([
      expect.stringContaining(shootFile('shoot.json')),
    ]);
  });

  it('is told when it holds the keys of the image models', async () => {
    await pickLisbon();
    await writeFile(credentialsPath(), damaged);
    await whileServing(shootOf);
    expect(toldAbout('image models')).toEqual([
      expect.stringContaining(credentialsPath()),
    ]);
  });

  it('is told once when a choice waits for it', async () => {
    await pickLisbon();
    await writeFile(
      shootFile('choices.json'),
      JSON.stringify([
        {
          action: 'one',
          photo: 'B',
          wants: 'out',
          because: null,
          madeAt: '2026-11-27T10:00:00.000Z',
          failed: null,
        },
      ]),
    );
    await writeFile(shootFile('photos.json'), damaged);
    await whileServing(async () => {
      await eventually(
        async () => toldAbout('choices in lisbon'),
        (told) => told.length > 0,
      );
      await Bun.sleep(severalTries);
    });
    expect(toldAbout('choices in lisbon')).toEqual([
      expect.stringContaining(shootFile('photos.json')),
    ]);
  });
});
