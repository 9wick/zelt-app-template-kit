import { Result } from '@praha/byethrow';
import * as v from 'valibot';
import { similarity, structure } from './similarity.js';

const relative = v.pipe(v.string(), v.nonEmpty(), v.check(s =>
  !s.startsWith('/') && !s.includes('\\') && !s.split('/').includes('..')));
const pattern = v.pipe(relative, v.regex(/^(?:[\w./-]|\{[a-zA-Z]\w*\})+$/));
const threshold = v.pipe(v.number(), v.minValue(0), v.maxValue(1));
const rule = v.pipe(
  v.strictObject({
    pattern,
    required: v.optional(v.boolean()),
    threshold: v.optional(threshold),
    similarity: v.optional(v.boolean()),
  }),
  v.check(r => r.similarity !== false || r.threshold === undefined,
    'threshold cannot be used with similarity: false'),
);
const common = { root: relative, ignore: v.array(v.string()) };
const config = v.strictObject({
  ...common,
  defaultThreshold: threshold,
  strictDirs: v.array(v.pipe(relative, v.check(dir =>
    dir === '.' || dir.split('/').every(part => part !== '' && part !== '.')))),
  rules: v.pipe(v.array(rule), v.nonEmpty()),
});
type Config = v.InferOutput<typeof config>;

const legacy = v.pipe(
  v.strictObject({ ...common, threshold, patterns: v.pipe(v.array(pattern), v.nonEmpty()) }),
  v.transform(({ root, ignore, threshold, patterns }): Config => ({
    root, ignore, defaultThreshold: threshold, strictDirs: ['.'],
    rules: patterns.map(pattern => ({ pattern })),
  })),
);
export const configSchema = v.union([config, legacy]);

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
  const groups = config.rules.map(rule => ({ rule, matcher: compile(rule.pattern), files: [] as string[] }));
  const issues: string[] = [];
  for (const path of paths) {
    const matches = groups.filter(group => group.matcher.test(path));
    if (matches.length === 0) {
      if (config.strictDirs.some(dir => dir === '.' || path.startsWith(dir + '/'))) {
        issues.push('UNMATCHED ' + path);
      }
    } else if (matches.length > 1) issues.push('AMBIGUOUS ' + path);
    else matches[0]!.files.push(path);
  }
  return { groups, issues };
}

export function check(config: Config, template: ReadonlyMap<string, string>, app: ReadonlyMap<string, string>) {
  const references = classify(config, [...template.keys()]);
  for (const { rule, files } of references.groups) {
    if (rule.similarity !== false && !files.length) references.issues.push('NO_EXAMPLE ' + rule.pattern);
  }
  if (references.issues.length) return Result.fail(references.issues);

  const { groups, issues } = classify(config, [...app.keys()]);
  const rows = groups.flatMap(({ rule, files }, index) => {
    if (rule.required && !files.length) issues.push('MISSING ' + rule.pattern);
    if (rule.similarity === false || !files.length) return [];
    const examples = references.groups[index]!.files.map(path => ({
      path, tokens: structure(path, template.get(path)!),
    }));
    return files.map(path => {
      const tokens = structure(path, app.get(path)!);
      const best = examples.map(example => ({
        example: example.path, score: similarity(tokens, example.tokens),
      })).reduce((a, b) => a.score >= b.score ? a : b);
      return { path, ...best, pass: best.score >= (rule.threshold ?? config.defaultThreshold) };
    });
  });
  if (!issues.length && groups.every(group => !group.files.length)) issues.push('EMPTY_TARGET');
  return Result.succeed({ rows, issues });
}
