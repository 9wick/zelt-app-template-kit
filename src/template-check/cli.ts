#!/usr/bin/env node
import { Result } from '@praha/byethrow';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import * as v from 'valibot';
import { check, configSchema } from './check.js';

function sources(root: string, ignore: readonly string[]) {
  const files = new Map<string, string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = relative(root, file).split(sep).join('/');
    if (!ignore.some(glob => posix.matchesGlob(path, glob))) files.set(path, readFileSync(file, 'utf8'));
  }
  return new Map([...files].sort(([a], [b]) => a.localeCompare(b, 'en')));
}

function run(args: string[]) {
  const [file, target] = args;
  if (!file || !target || args.length !== 2) {
    return Result.fail('Usage: zelt-template-check <template.config.json> <app-directory>');
  }
  try {
    const parsed = v.safeParse(configSchema, JSON.parse(readFileSync(file, 'utf8')));
    if (!parsed.success) return Result.fail(v.summarize(parsed.issues));
    const config = parsed.output;
    const result = check(
      config,
      sources(resolve(dirname(file), config.root), config.ignore),
      sources(resolve(target, config.root), config.ignore),
    );
    if (Result.isFailure(result)) return Result.fail(result.error.join('\n'));
    return result;
  } catch (error) {
    return Result.fail(String(error));
  }
}

const result = run(process.argv.slice(2));
if (Result.isFailure(result)) {
  console.error(result.error);
  process.exitCode = 2;
} else {
  const { rows, issues } = result.value;
  for (const issue of issues) console.log(issue);
  for (const row of rows) {
    console.log(row.pass ? 'PASS' : 'LOW', (row.score * 100).toFixed(2) + '%', row.path, '→', row.example);
  }
  const passed = rows.filter(row => row.pass).length;
  console.log(`PASS ${passed}  LOW ${rows.length - passed}  STRUCTURE ${issues.length}`);
  process.exitCode = passed === rows.length && !issues.length ? 0 : 1;
}
