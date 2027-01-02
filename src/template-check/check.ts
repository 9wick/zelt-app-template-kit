import { Result } from '@praha/byethrow';
import * as v from 'valibot';
import { similarity, structure } from './similarity.js';

const relative = v.pipe(v.string(), v.nonEmpty(), v.check(s =>
  !s.startsWith('/') && !s.includes('\\') && !s.split('/').includes('..')));
const pattern = v.pipe(relative, v.regex(/^(?:[\w./-]|\{[a-zA-Z]\w*\})+$/));
export const configSchema = v.strictObject({
  root: relative,
  threshold: v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
  patterns: v.pipe(v.array(pattern), v.nonEmpty()),
  ignore: v.array(v.string()),
});
type Config = v.InferOutput<typeof configSchema>;

function compile(pattern: string) {
  const names = new Set<string>();
  const expression = pattern.replaceAll('.', '\\.').replace(/\{(\w+)\}/g, (_, name: string) => {
    if (names.has(name)) return '\\k<' + name + '>';
    names.add(name);
    return '(?<' + name + '>[^/]+)';
  });
  return new RegExp('^' + expression + '$');
}

function classify(config: Config, paths: string[]) {
  const groups = config.patterns.map(pattern => ({ pattern, matcher: compile(pattern), files: [] as string[] }));
  const issues: string[] = [];
  for (const path of paths) {
    const matches = groups.filter(group => group.matcher.test(path));
    if (matches.length === 0) issues.push('UNMATCHED ' + path);
    else if (matches.length > 1) issues.push('AMBIGUOUS ' + path);
    else matches[0]!.files.push(path);
  }
  return { groups, issues };
}

function references(config: Config, files: ReadonlyMap<string, string>) {
  const { groups, issues } = classify(config, [...files.keys()]);
  for (const group of groups) {
    if (!group.files.length) issues.push('NO_EXAMPLE ' + group.pattern);
  }
  if (issues.length) return Result.fail(issues);
  return Result.succeed(groups.map(group => group.files.map(path => ({
    path, tokens: structure(path, files.get(path)!),
  }))));
}

export function check(config: Config, template: ReadonlyMap<string, string>, app: ReadonlyMap<string, string>) {
  const examples = references(config, template);
  if (Result.isFailure(examples)) return examples;
  const { groups, issues } = classify(config, [...app.keys()]);
  const rows = groups.flatMap((group, index) => group.files.map(path => {
    const tokens = structure(path, app.get(path)!);
    const best = examples.value[index]!.map(example => ({
      example: example.path, score: similarity(tokens, example.tokens),
    })).reduce((a, b) => a.score >= b.score ? a : b);
    return { path, ...best, pass: best.score >= config.threshold };
  }));
  if (!rows.length && !issues.length) issues.push('EMPTY_TARGET');
  return Result.succeed({ rows, issues });
}
