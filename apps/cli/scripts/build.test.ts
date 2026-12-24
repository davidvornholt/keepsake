import { afterAll, beforeAll, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';

let folder = '';

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'keepsake-build-'));
  await Promise.all([
    Bun.write(join(folder, 'bunfig.toml'), 'preload = ["./preload.ts"]\n'),
    Bun.write(join(folder, 'preload.ts'), 'console.error("preloaded");\n'),
    // A file where the shoots would be, so keepsake fails if it takes this.
    Bun.write(join(folder, 'blocker'), ''),
    Bun.write(join(folder, '.env'), `XDG_DATA_HOME=${folder}/blocker\n`),
  ]);
});

afterAll(async () => {
  await rm(folder, { recursive: true, force: true });
});

const compileTimeout = 120_000;

// The Nix package and `bun run install:user` both compile with this script.
it(
  'compiles a keepsake that runs no code and takes no settings from the folder it starts in',
  async () => {
    const binary = join(folder, 'keepsake');
    const build = Bun.spawnSync(
      [process.execPath, join(import.meta.dir, 'build.ts'), binary],
      { cwd: join(import.meta.dir, '..'), stdout: 'ignore', stderr: 'pipe' },
    );
    expect(build.stderr.toString()).toBe('');
    expect(build.exitCode).toBe(0);
    const child = Bun.spawn([binary, 'shoots'], {
      cwd: folder,
      env: Object.fromEntries([['HOME', folder]]),
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    });
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    expect(stderr).toBe('');
    expect(JSON.parse(stdout)).toEqual({ shoots: [] });
    expect(exitCode).toBe(0);
  },
  compileTimeout,
);
