#!/usr/bin/env node

import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { analyze } from './index.js';
import type { AnalysisResult } from './types.js';

const require = createRequire(import.meta.url);
const VERSION: string = (require('../package.json') as { version: string }).version;

// TTY-aware color helpers - only emit escape codes when stdout is a real terminal
const isTTY = process.stdout.isTTY === true;

const c = {
  bold: (s: string) => (isTTY ? `\x1b[1m${s}\x1b[0m` : s),
  dim: (s: string) => (isTTY ? `\x1b[2m${s}\x1b[0m` : s),
  cyan: (s: string) => (isTTY ? `\x1b[36m${s}\x1b[0m` : s),
  yellow: (s: string) => (isTTY ? `\x1b[33m${s}\x1b[0m` : s),
  green: (s: string) => (isTTY ? `\x1b[32m${s}\x1b[0m` : s),
  red: (s: string) => (isTTY ? `\x1b[31m${s}\x1b[0m` : s),
};

function formatBytes(bytes: number): string {
  const roundedMiB = Number((bytes / 1024 / 1024).toFixed(2));
  const roundedKiB = Number((bytes / 1024).toFixed(1));
  if (bytes >= 1024 * 1024 * 1024 || roundedMiB >= 1024) {
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB`;
  }
  if (bytes >= 1024 * 1024 || roundedKiB >= 1024) {
    return `${(bytes / 1024 / 1024).toFixed(2)} MiB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(1)} KiB`;
  }
  return `${bytes} B`;
}

function printHelp(): void {
  console.log(`
${c.bold('docker-context-scout')} v${VERSION}

Analyze Docker build context size and suggest .dockerignore rules.

${c.bold('Usage:')}
  docker-context-scout [path] [options]

${c.bold('Arguments:')}
  path                    Directory to analyze (default: current directory)

${c.bold('Options:')}
  --fix                   Append suggested rules to .dockerignore
  --json                  Output results as JSON (for CI pipelines)
  --threshold <MB>        Only show files/dirs above this size in MB
  --version, -v           Show version number
  --help, -h              Show this help message

${c.bold('Examples:')}
  docker-context-scout
  docker-context-scout ./my-app --fix
  docker-context-scout /path/to/project --json
  docker-context-scout . --threshold 10
`);
}

function printPretty(result: AnalysisResult, thresholdBytes: number, thresholdEnabled: boolean): void {
  const hr = c.dim('-'.repeat(60));

  console.log('');
  console.log(c.bold('  Docker Context Scout'));
  console.log(hr);
  console.log(`  Path:        ${c.cyan(result.analyzedPath)}`);
  console.log(`  Total size:  ${c.yellow(formatBytes(result.totalSizeBytes))} (${result.fileCount} files)`);

  if (!result.dockerfileFound) {
    console.log(`  ${c.yellow('Note: No Dockerfile found in the analyzed directory.')}`);
  }

  const dockerignoreFound =
    result.existingDockerignoreRules.length > 0 ||
    fs.existsSync(path.join(result.analyzedPath, '.dockerignore'));
  if (dockerignoreFound) {
    console.log(`  .dockerignore: ${result.existingDockerignoreRules.length} existing rules`);
  } else {
    console.log('  .dockerignore: not found');
  }

  console.log('');
  console.log(c.bold('  Top items by size:'));
  console.log(hr);

  const filtered = thresholdEnabled
    ? result.topOffenders.filter((e) => e.size > thresholdBytes)
    : result.topOffenders;

  if (filtered.length === 0) {
    console.log(c.dim(thresholdEnabled
      ? `  No items above ${formatBytes(thresholdBytes)}.`
      : '  No items found.'));
  } else {
    for (const entry of filtered) {
      const type = entry.isDirectory ? 'dir ' : 'file';
      const label = `  [${type}]  ${entry.path}`;
      const size = formatBytes(entry.size).padStart(10);
      console.log(`${label.padEnd(50)} ${c.yellow(size)}`);
    }
  }

  if (result.suggestedRules.length > 0) {
    console.log('');
    console.log(c.bold('  Suggested .dockerignore rules:'));
    console.log(hr);

    for (const rule of result.suggestedRules) {
      const savings = formatBytes(rule.estimatedSavingsBytes);
      console.log(
        `  ${c.green(rule.pattern.padEnd(25))}  saves ~${c.yellow(savings.padStart(10))}  ${c.dim(rule.reason)}`
      );
    }

    console.log('');
    console.log(hr);
    console.log(
      `  Estimated context after optimization: ${c.green(formatBytes(result.estimatedReducedSizeBytes))}`
    );
    console.log(
      `  Potential reduction: ${c.green(String(result.reductionPercentage) + '%')} (${formatBytes(
        result.totalSizeBytes - result.estimatedReducedSizeBytes
      )})`
    );
  } else {
    console.log('');
    console.log(c.green('  No additional optimizations found. Your .dockerignore looks good.'));
  }

  console.log('');
}

function applyFix(targetPath: string, result: AnalysisResult): void {
  if (result.suggestedRules.length === 0) {
    console.error('Nothing to add - no new suggestions.');
    return;
  }

  const dockerignorePath = path.join(targetPath, '.dockerignore');
  // Docker treats '#' as a comment only at column 1. An inline comment would be
  // read as part of the pattern, so the rule would never match a real build.
  // Put each reason on its own line above the bare pattern.
  const block = result.suggestedRules.map((r) => `# ${r.reason}\n${r.pattern}`).join('\n');

  if (fs.existsSync(dockerignorePath)) {
    fs.appendFileSync(dockerignorePath, `\n# Added by docker-context-scout\n${block}\n`, 'utf-8');
    console.error(`Appended ${result.suggestedRules.length} rules to ${dockerignorePath}`);
  } else {
    fs.writeFileSync(
      dockerignorePath,
      `# .dockerignore - generated by docker-context-scout\n${block}\n`,
      'utf-8'
    );
    console.error(`Created ${dockerignorePath} with ${result.suggestedRules.length} rules`);
  }
}

function parseThreshold(args: string[]): number {
  const thresholdIndexes = args.reduce<number[]>((indexes, arg, index) => {
    if (arg === '--threshold') indexes.push(index);
    return indexes;
  }, []);
  if (thresholdIndexes.length === 0) return 0;
  if (thresholdIndexes.length > 1) {
    console.error('Error: --threshold may only be provided once.');
    process.exit(1);
  }
  const idx = thresholdIndexes[0];
  const raw = args[idx + 1];
  if (!raw || raw.startsWith('--')) {
    console.error('Error: --threshold requires a numeric value in MB (e.g. --threshold 10)');
    process.exit(1);
  }
  const mb = Number(raw);
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim()) || !Number.isFinite(mb) || mb < 0) {
    console.error(`Error: invalid threshold value "${raw}". Must be a non-negative number.`);
    process.exit(1);
  }
  const bytes = mb * 1024 * 1024;
  if (!Number.isFinite(bytes)) {
    console.error(`Error: invalid threshold value "${raw}". Must be a non-negative number.`);
    process.exit(1);
  }
  return bytes;
}

function exitWithError(err: unknown, jsonMode: boolean): never {
  const message = err instanceof Error ? err.message : String(err);
  if (jsonMode) {
    console.error(JSON.stringify({ error: message }));
  } else {
    console.error(`Error: ${message}`);
  }
  process.exit(1);
}

function main(): void {
  const args = process.argv.slice(2);

  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    process.exit(0);
  }

  if (args.includes('--version') || args.includes('-v')) {
    console.log(VERSION);
    process.exit(0);
  }

  const jsonMode = args.includes('--json');
  const fixMode = args.includes('--fix');
  const thresholdBytes = parseThreshold(args);

  const supportedOptions = new Set(['--fix', '--json', '--threshold']);
  for (const arg of args) {
    if (arg.startsWith('-') && !supportedOptions.has(arg)) {
      console.error(`Error: unknown option "${arg}".`);
      process.exit(1);
    }
  }

  const positional = args.filter(
    (a, i) =>
      !a.startsWith('-') &&
      (i === 0 || args[i - 1] !== '--threshold')
  );
  if (positional.length > 1) {
    console.error('Error: only one analysis path may be provided.');
    process.exit(1);
  }
  const targetPath = positional[0] ?? process.cwd();

  let result: AnalysisResult;
  try {
    result = analyze(targetPath);
  } catch (err) {
    exitWithError(err, jsonMode);
  }

  if (jsonMode) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    printPretty(result, thresholdBytes, args.includes('--threshold'));
  }

  if (fixMode) {
    try {
      applyFix(targetPath, result);
    } catch (err) {
      exitWithError(err, jsonMode);
    }
  }
}

main();
