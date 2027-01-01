// Serves the page with made-up shoots, the way `keepsake serve` does, with
// stand-ins for the programs it calls. The browser journeys run the
// production build, `dist/keepsake`; `source` after the port runs the
// command from source instead, which reloads the page when its source changes.
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { otherEdits, writeComparison } from './made-up/comparison.ts';
import { writeFolders } from './made-up/folders.ts';
import { type Wanted, writeShoot } from './made-up/shoot.ts';
import { warm } from './warm.ts';

const [, , port = '', from = 'build'] = process.argv;
const keepsake =
  from === 'source'
    ? [process.execPath, join(import.meta.dir, '..', 'src', 'app', 'cli.ts')]
    : [join(import.meta.dir, '..', 'dist', 'keepsake')];
const home = await mkdtemp(join(tmpdir(), 'keepsake-browser-'));
const tools = join(home, 'tools');
const photos = join(home, 'photos');

const wanted: ReadonlyArray<Wanted> = [
  {
    name: 'lisbon',
    title: 'Lisbon',
    about: 'Lisbon, May 2026',
    month: '2026-05',
    step: 'published',
    toRate: true,
    seed: 0,
  },
  {
    name: 'porto',
    title: 'Porto',
    about: 'Porto, June 2026',
    month: '2026-06',
    step: 'published',
    toRate: true,
    added: 'front',
    seed: 3,
  },
  {
    name: 'faro',
    title: 'Faro',
    about: 'Faro, July 2026',
    month: '2026-07',
    step: 'edited',
    seed: 7,
  },
  {
    name: 'braga',
    title: 'Braga',
    about: 'Braga, July 2026',
    month: '2026-07',
    step: 'culled',
    seed: 9,
  },
  {
    name: 'evora',
    title: 'Évora',
    about: 'Évora, August 2026',
    month: '2026-08',
    step: 'scanned',
    seed: 11,
  },
  {
    name: 'sagres',
    title: 'Sagres',
    about: 'Sagres, September 2026',
    month: '2026-09',
    step: 'chosen',
    seed: 13,
  },
  {
    name: 'aveiro',
    title: 'Aveiro',
    about: 'Aveiro, September 2026',
    month: '2026-09',
    step: 'scanned',
    stopped: 'The model’s limit is reached. It is free again at 14:00.',
    seed: 17,
  },
  {
    name: 'obidos',
    title: 'Óbidos',
    about: 'Óbidos, October 2026',
    month: '2026-10',
    step: 'chosen',
    isOrdered: 'at-work',
    seed: 19,
  },
  {
    name: 'sintra',
    title: 'Sintra',
    about: 'Sintra, October 2026',
    month: '2026-10',
    step: 'chosen',
    isOrdered: 'waits-for-money',
    seed: 37,
  },
  {
    name: 'cascais',
    title: 'Cascais',
    about: 'Cascais, October 2026',
    month: '2026-10',
    step: 'edited',
    seed: 29,
  },
  {
    name: 'nazare',
    title: 'Nazaré',
    about: 'Nazaré, November 2026',
    month: '2026-11',
    step: 'edited',
    seed: 31,
    failedTakeOut: 'Immich did not take it out of the album.',
  },
  {
    name: 'setubal',
    title: 'Setúbal',
    about: 'Setúbal, December 2026',
    month: '2026-12',
    step: 'published',
    added: 'behind',
    seed: 41,
  },
  {
    name: 'tomar',
    title: 'Tomar',
    about: 'Tomar, November 2026',
    month: '2026-11',
    step: 'edited',
    seed: 23,
  },
];
for (const shoot of [...wanted, ...otherEdits]) {
  await writeShoot(join(home, 'keepsake', 'shoots'), shoot);
}
await writeComparison(home);
await Bun.write(
  join(home, '.config', 'keepsake', 'credentials.json'),
  JSON.stringify({
    vertex: { apiKey: 'made-up', endpoint: 'https://vertex.invalid' },
    openai: { apiKey: 'made-up', endpoint: null },
  }),
);

/** Puts a program where the server finds it: one of the stand-ins here. */
const standIn = async (name: string, script: string) => {
  const program = join(tools, name);
  await Bun.write(
    program,
    `#!/bin/sh\nexec '${process.execPath}' '${join(import.meta.dir, 'made-up', script)}' "$@"\n`,
  );
  await chmod(program, 0o755);
  return program;
};

await mkdir(tools);
await standIn('magick', 'magick.ts');
await standIn('exiftool', 'exiftool.ts');
await standIn('photos', 'photos.ts');
await writeFolders(photos);

const serveOn = (at: number) =>
  Bun.spawn([...keepsake, 'serve', '--port', String(at), '--photos', photos], {
    // Built from entries because environment variable names are not camelCase.
    env: Object.fromEntries([
      ['HOME', home],
      ['XDG_DATA_HOME', home],
      ['XDG_CACHE_HOME', join(home, 'cache')],
      ['NODE_ENV', 'production'],
      ['PATH', tools],
    ]),
    cwd: join(import.meta.dir, '..'),
    stdout: 'pipe',
    stderr: 'inherit',
  });

/** How long a server that warming lost may take to end, so it can say how. */
const endingMillis = 2000;

/**
 * Why warming failed, with how its server ended if it did, since a server
 * that the system stopped, as for lack of memory, prints nothing itself.
 */
const whyNotWarm = async (lost: Bun.Subprocess, error: unknown) => {
  const hasEnded = await Promise.race([
    lost.exited.then(() => true),
    Bun.sleep(endingMillis).then(() => false),
  ]);
  const { exitCode, signalCode } = lost;
  let ending = 'its server still runs';
  if (hasEnded) {
    ending =
      signalCode === null
        ? `its server ended with exit code ${exitCode}`
        : `its server was stopped with ${signalCode}`;
  }
  return `${error instanceof Error ? error.message : String(error)}; ${ending}`;
};

/**
 * When warming ends at the latest, counted from the start of this program.
 * Playwright gives up on the test server 120 s after it, and a busy CI runner
 * can need longer than that to make every picture.
 */
const warmUntilMillis = 75_000;

// One server makes what is kept from then on. The tests get the one after it,
// which has all of it from the start. Warming only spares the first tests
// the wait, so when it fails or takes too long, they make the rest themselves.
const warming = serveOn(Number(port) + 1);
let server = warming;
let isStopped = false;
const stop = () => {
  isStopped = true;
  server.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// It says where it is once it can be reached.
// eslint-disable-next-line no-unreachable-loop -- Only the first line is wanted, and the loop waits for it.
for await (const said of warming.stdout.pipeThrough(new TextDecoderStream())) {
  try {
    await warm(
      String(JSON.parse(said).url),
      AbortSignal.timeout(Math.max(0, warmUntilMillis - performance.now())),
    );
  } catch (error) {
    // Stopping this program ends the warming server too, which is no failure.
    if (!isStopped) {
      process.stderr.write(
        `Not all pictures are made ahead, because warming failed: ${await whyNotWarm(warming, error)}\n`,
      );
    }
  }
  break;
}
warming.kill();
await warming.exited;
if (!isStopped) {
  server = serveOn(Number(port));
  await server.exited;
}
await rm(home, { recursive: true, force: true });
