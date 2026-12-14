/**
 * Repology Official Program Snapshot Refresh CLI (`npm run programs:refresh`).
 * Fetches permitted official sources, normalizes & validates records strictly, detects
 * structured diffs, preserves valid snapshots on failure, and writes atomically on success.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  formatChangeSummaryMarkdown,
  generateSnapshotsModuleSource,
  runProgramSnapshotRefresh,
} from '../src/hub/program-ingestion.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SNAPSHOTS_PATH = path.join(ROOT_DIR, 'src', 'hub', 'programs-official-snapshots.js');
const FRESHNESS_PATH = path.join(ROOT_DIR, 'src', 'hub', 'programs-freshness.json');

export function parseCliArgs(argv = []) {
  const opts = {
    dryRun: false,
    program: 'all',
    year: 'all',
    hydrateIdeas: false,
    maxIdeasPages: 20,
    importGSSoCPath: null,
    reportFile: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--hydrate-ideas') {
      opts.hydrateIdeas = true;
    } else if (arg === '--no-hydrate-ideas') {
      opts.hydrateIdeas = false;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--program' && argv[i + 1]) {
      opts.program = argv[++i];
    } else if (arg.startsWith('--program=')) {
      opts.program = arg.slice('--program='.length);
    } else if (arg === '--year' && argv[i + 1]) {
      opts.year = argv[++i];
    } else if (arg.startsWith('--year=')) {
      opts.year = arg.slice('--year='.length);
    } else if (arg === '--max-ideas' && argv[i + 1]) {
      opts.maxIdeasPages = Math.max(1, Number.parseInt(argv[++i], 10) || 20);
    } else if (arg.startsWith('--max-ideas=')) {
      opts.maxIdeasPages = Math.max(1, Number.parseInt(arg.slice('--max-ideas='.length), 10) || 20);
    } else if (arg === '--import-gssoc' && argv[i + 1]) {
      opts.importGSSoCPath = argv[++i];
    } else if (arg.startsWith('--import-gssoc=')) {
      opts.importGSSoCPath = arg.slice('--import-gssoc='.length);
    } else if (arg === '--report-file' && argv[i + 1]) {
      opts.reportFile = argv[++i];
    } else if (arg.startsWith('--report-file=')) {
      opts.reportFile = arg.slice('--report-file='.length);
    }
  }
  return opts;
}

export function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  const tmpPath = path.join(dir, `.tmp.${path.basename(targetPath)}.${process.pid}`);
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, targetPath);
}

export function printHelp() {
  console.log(`Usage: npm run programs:refresh -- [options]

Options:
  --dry-run                  Validate and print diff summary without modifying files
  --program <name>           Target program: all | gsoc | gssoc | gsoc-2026 | gsoc-2027 (default: all)
  --year <year>              Target year: all | 2026 | 2027 (default: all)
  --hydrate-ideas            Enable conservative robots-aware GSoC ideas-page hydration
  --no-hydrate-ideas         Skip external ideas-page hydration (default)
  --max-ideas <count>        Max ideas pages hydrated per run (default: 20)
  --import-gssoc <file>      Import manually exported GSSoC JSON file (respects robots.txt)
  --report-file <path>       Write Markdown change summary report to file
  -h, --help                 Show this help message
`);
}

export async function runCli(argv = process.argv.slice(2), deps = {}) {
  const opts = parseCliArgs(argv);
  if (opts.help) {
    printHelp();
    return 0;
  }

  const snapshotsPath = deps.snapshotsPath || SNAPSHOTS_PATH;
  const freshnessPath = deps.freshnessPath || FRESHNESS_PATH;

  const currentSnapshots =
    deps.currentSnapshots ||
    (snapshotsPath === SNAPSHOTS_PATH
      ? await import('../src/hub/programs-official-snapshots.js')
      : await import(/* @vite-ignore */ `${pathToFileURL(snapshotsPath).href}?t=${Date.now()}`));
  const currentFreshness = fs.existsSync(freshnessPath)
    ? JSON.parse(fs.readFileSync(freshnessPath, 'utf8'))
    : { schemaVersion: 1, programs: {} };

  let manualGSSoCPayload = null;
  if (opts.importGSSoCPath) {
    const resolvedImport = path.resolve(ROOT_DIR, opts.importGSSoCPath);
    if (!fs.existsSync(resolvedImport)) {
      console.error(`[ERROR] GSSoC import file not found: ${resolvedImport}`);
      return 1;
    }
    try {
      manualGSSoCPayload = JSON.parse(fs.readFileSync(resolvedImport, 'utf8'));
    } catch (err) {
      console.error(`[ERROR] Failed to parse GSSoC JSON file: ${err.message}`);
      return 1;
    }
  }

  const report = await runProgramSnapshotRefresh({
    currentSnapshots,
    currentFreshness,
    program: opts.program,
    year: opts.year,
    dryRun: opts.dryRun,
    hydrateIdeas: opts.hydrateIdeas,
    maxIdeasPages: opts.maxIdeasPages,
    manualGSSoCPayload,
    fetchImpl: deps.fetchImpl || globalThis.fetch,
    nowFn: deps.nowFn || (() => Date.now()),
  });

  const markdown = formatChangeSummaryMarkdown(report);
  console.log(markdown);

  if (opts.reportFile) {
    const resolvedReport = path.resolve(ROOT_DIR, opts.reportFile);
    fs.mkdirSync(path.dirname(resolvedReport), { recursive: true });
    writeFileAtomic(resolvedReport, `${markdown}\n`);
  }

  if (report.shouldWriteSnapshots) {
    const moduleSource = generateSnapshotsModuleSource(report.nextSnapshots);
    writeFileAtomic(snapshotsPath, moduleSource);
    console.log(`\n[WRITTEN] Updated snapshots cleanly: ${path.relative(ROOT_DIR, snapshotsPath)}`);
  } else {
    console.log(`\n[PRESERVED] Snapshots unchanged (${opts.dryRun ? 'dry-run mode' : 'no valid changes / preserved on failure'}).`);
  }

  if (report.shouldWriteFreshness) {
    writeFileAtomic(freshnessPath, `${JSON.stringify(report.nextFreshness, null, 2)}\n`);
    console.log(`[WRITTEN] Updated freshness manifest: ${path.relative(ROOT_DIR, freshnessPath)}`);
  }

  return report.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error('[FATAL] Program snapshot refresh failed:', err);
      process.exitCode = 1;
    });
}
