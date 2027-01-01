// Compiles keepsake and the page it serves into one binary, at dist/keepsake
// or the path given as the first argument. Bun's command line can't use
// plugins, and the page's styles need one.
import process from 'node:process';
import tailwind from 'bun-plugin-tailwind';

const { success, logs } = await Bun.build({
  entrypoints: ['src/app/cli.ts'],
  compile: {
    outfile: process.argv[2] ?? 'dist/keepsake',
    // Agents start keepsake inside repositories other people wrote, so it
    // must not run their bunfig.toml's preloads or take settings from their
    // .env. build.test.ts holds this.
    autoloadBunfig: false,
    autoloadDotenv: false,
  },
  target: 'bun',
  minify: true,
  plugins: [tailwind],
  define: { 'process.env.NODE_ENV': '"production"' },
  throw: false,
});
for (const log of logs) {
  process.stderr.write(`${String(log)}\n`);
}
process.exit(success ? 0 : 1);
