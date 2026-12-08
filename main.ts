// Token radar, model radar-3 (Node 22.18+, standard library only).
//
// Feed it the sealed snapshot (/input/snapshot.json, or --input <file|dir>) and it scores every
// pre-token protocol with the model in lib/model.ts, writes the ranked board to
// /output/board.json, and copies this repository's dashboard/ and screenshots/ into /output.
// It finishes by writing /output/dossier.json, the summary the judge reads, using the vendored
// make.fun library, and prints a short report: the board's size, the calibration check, and
// where every file went.
//
// The dashboard is a static page with no framework and no network: dashboard/index.html,
// dashboard/app.css and dashboard/app.js read /output/data.js, which this program writes from
// the same board. The page is a starting point, not a winner: it covers the watchlist, states
// the model and gives every protocol a farm plan. Change the model, the page or the plan; keep
// the gate's shape.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';
import { radarScript, readSnapshot, scoreSnapshot, validateBoard } from './lib/model.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const DOSSIER_TEXT_CAP = 65_536;
const SHOT_LIMITS = { max: 4, max_bytes: 524_288 };
const SHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Read `--name value` or `--name=value` out of argv, or answer with the fallback. */
function readFlag(name: string, fallback: string): string {
  const argv = process.argv;
  const separate = argv.indexOf(`--${name}`);
  if (separate >= 0 && separate + 1 < argv.length) return argv[separate + 1]!;
  const joined = argv.find((token) => token.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyDirFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** Fail with a message on stderr and a non-zero exit, after the program's own checks. */
function fail(message: string, code: number): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

const inputOpt = readFlag('input', '/input');
const snapshotPath = inputOpt.endsWith('.json') ? inputOpt : join(inputOpt, 'snapshot.json');
if (!existsSync(snapshotPath)) {
  fail(`no snapshot at ${snapshotPath}: pass --input <snapshot.json|directory> or mount the sealed /input`, 2);
}
const outDir = readFlag('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const sealed = readSnapshot(readFileSync(snapshotPath, 'utf8'));
const { board, radar } = scoreSnapshot(sealed);
const problem = validateBoard(board, sealed);
if (problem !== null) {
  fail(`the model wrote a board the gate refuses: ${problem}`, 1);
}

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(outDir, 'data.js'), radarScript(radar));

copyDirFiles(join(repoRoot, 'dashboard'), join(outDir, 'dashboard'));
const shotNames = copyDirFiles(join(repoRoot, 'screenshots'), join(outDir, 'screenshots'));
if (shotNames.length < 3) {
  fail(`screenshots/ holds ${shotNames.length} image${shotNames.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`, 1);
}
const badShot = shotNames.find((name) => !SHOT_NAME.test(name));
if (badShot !== undefined) {
  fail(`screenshots/${badShot}: a name is letters, digits and . _ -, 1 to 128 characters`, 1);
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(outDir, 'dossier.json'), buildDossier(outDir, { text_max_bytes: DOSSIER_TEXT_CAP, screenshots: SHOT_LIMITS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

const calibration = radar.calibration;
const dossierBytes = statSync(join(outDir, 'dossier.json')).size;
const report = [
  `token radar: ${sealed.protocols.length} protocols, ${sealed.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)`,
  `token radar: calibration on ${calibration.sample_size} tokenized protocols: median implied / market cap ${calibration.median_ratio}, ${calibration.within_2x} within 2x (${Math.round(calibration.within_2x_share * 100)}%)`,
  `token radar: wrote ${join(outDir, 'board.json')}, ${join(outDir, 'data.js')}, ${join(outDir, 'dashboard')} (3 files), ${join(outDir, 'screenshots')} (${shotNames.length} images) and ${join(outDir, 'dossier.json')} (${dossierBytes} bytes)`,
];
process.stdout.write(`${report.join('\n')}\n`);
