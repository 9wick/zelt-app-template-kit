import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';

function fixture(t) {
  mkdirSync('.tmp', { recursive: true });
  const dir = mkdtempSync('.tmp/check-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (path, content) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  };
  const run = (config = { patterns: ['{category}/{action}.usecase.ts'], threshold: 1 }) => {
    write('template.config.json', JSON.stringify({
      root: 'src', ignore: ['generated/**', '**/*.test.ts'], ...config,
    }));
    return spawnSync(process.execPath, [
      resolve('dist/template-check/cli.js'), join(dir, 'template.config.json'), join(dir, 'app'),
    ], { encoding: 'utf8' });
  };
  return { write, run };
}

test('matches the closest example across categories, including the threshold itself', t => {
  const { write, run } = fixture(t);
  write('src/book/a.usecase.ts', 'function a() { return 1; }');
  write('src/book/b.usecase.ts', 'function b(book) { return book.save(); }');
  write('app/src/order/add.usecase.ts', 'function add(order) { return order.save(); }');
  write('app/src/generated/other.ts', '');
  write('src/book/other.test.ts', '');
  const result = run();
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /PASS 100.00% order\/add.usecase.ts → book\/b.usecase.ts/);
});

test('reports low scores, extra path levels and inconsistent repeated names together', t => {
  const { write, run } = fixture(t);
  write('src/book/book.usecase.ts', 'function b(book) { return book.save(); }');
  write('app/src/order/order.usecase.ts', 'function add(order) { return order.delete(); }');
  write('app/src/order/other.usecase.ts', '');
  write('app/src/query/order/get.usecase.ts', '');
  const result = run({ threshold: 1, patterns: ['{category}/{category}.usecase.ts'] });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /LOW .*order\/order.usecase.ts → book\/book.usecase.ts/);
  assert.match(result.stdout, /UNMATCHED order\/other.usecase.ts/);
  assert.match(result.stdout, /UNMATCHED query\/order\/get.usecase.ts/);
});

test('rejects incomplete, ambiguous and unused template definitions', t => {
  const { write, run } = fixture(t);
  write('src/book/a.usecase.ts', 'const a = 1;');
  write('src/extra.ts', '');
  write('app/src/book/a.usecase.ts', 'const a = 1;');
  const result = run({ defaultThreshold: 1, strictDirs: ['.'], rules: [
    { pattern: '{category}/{action}.usecase.ts' }, { pattern: 'book/{action}.usecase.ts' },
    { pattern: 'missing.ts' },
  ] });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /UNMATCHED extra.ts/);
  assert.match(result.stderr, /AMBIGUOUS book\/a.usecase.ts/);
  assert.match(result.stderr, /NO_EXAMPLE missing.ts/);
});

test('checks required paths and limits unmatched reports to strict subtrees', t => {
  const { write, run } = fixture(t);
  write('src/app.ts', '');
  write('src/other.ts', '');
  write('app/src/usecase/book/order.input.ts', '');
  write('app/src/usecase/book/book.test.ts', '');
  write('app/src/usecases/other.ts', '');
  write('app/src/api/http/command/extra.ts', '');
  const result = run({
    defaultThreshold: 0.9, strictDirs: ['usecase', 'api/http/command'],
    rules: [
      { pattern: 'app.ts', required: true },
      { pattern: 'usecase/{category}/{category}.input.ts', similarity: false },
    ],
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /MISSING app\.ts/);
  assert.match(result.stdout, /UNMATCHED usecase\/book\/order.input.ts/);
  assert.match(result.stdout, /UNMATCHED api\/http\/command\/extra.ts/);
  assert.match(result.stdout, /STRUCTURE 3/);
});

test('uses the rule threshold outside strict directories and the default elsewhere', t => {
  const { write, run } = fixture(t);
  for (const path of ['app.ts', 'job/book/add.handler.ts']) {
    write('src/' + path, 'function add(book) { return book.save(); }');
    write('app/src/' + path, 'function add(book) { return book.create(); }');
  }
  const result = run({
    defaultThreshold: 1, strictDirs: [],
    rules: [{ pattern: 'app.ts' }, { pattern: 'job/{category}/{name}.handler.ts', threshold: 0.7 }],
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /LOW .* app\.ts/);
  assert.match(result.stdout, /PASS .* job\/book\/add.handler.ts/);
});

test('a path-only match satisfies required without an example or score', t => {
  const { write, run } = fixture(t);
  write('src/other.ts', '');
  write('app/src/book/book.input.ts', 'const a = 1;');
  const result = run({
    defaultThreshold: 1, strictDirs: [],
    rules: [{ pattern: '{category}/{category}.input.ts', required: true, similarity: false }],
  });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /PASS 0  LOW 0  STRUCTURE 0/);
});

test('rejects invalid thresholds and contradictory rules', t => {
  const { run } = fixture(t);
  for (const rule of [{ threshold: 1.1 }, { similarity: false, threshold: 0 }]) {
    const result = run({ defaultThreshold: 1, strictDirs: [], rules: [{ pattern: 'app.ts', ...rule }] });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /threshold/i);
  }
});

const controllers = {
  defaultThreshold: 0.8, strictDirs: ['.'],
  rules: [{ pattern: '{name}.controller.ts', similarity: 'method', threshold: 1 }],
};

test('scores each controller method independently across all examples', t => {
  const { write, run } = fixture(t);
  write('src/book.controller.ts', 'class Book { save(book) { return book.save(); } }');
  write('src/item.controller.ts', 'class Item { get() { return 1; } extra() {} }');
  const path = 'app/src/order.controller.ts';
  const start = 'class Order { constructor() {} add(order) { return order.save(); }';
  write(path, start + '}');
  const single = run(controllers);
  assert.equal(single.status, 0, single.stderr + single.stdout);
  assert.match(single.stdout, /PASS 100\.00% order\.controller\.ts#Order.add → book\.controller\.ts#Book.save/);
  write(path, start + ' read() { return 2; } remove(order) { return order.delete(); } }');
  const multiple = run(controllers);
  assert.equal(multiple.status, 1, multiple.stderr + multiple.stdout);
  assert.equal(multiple.stdout.split('\n')[0], single.stdout.split('\n')[0]);
  assert.match(multiple.stdout, /PASS 100\.00% order\.controller\.ts#Order.read → item\.controller\.ts#Item.get/);
  assert.match(multiple.stdout, /LOW .* order\.controller\.ts#Order.remove/);
  assert.match(multiple.stdout, /PASS 2  LOW 1  STRUCTURE 0/);
});

test('reports missing method examples and empty controllers on the appropriate side', t => {
  const { write, run } = fixture(t);
  write('src/book.controller.ts', 'abstract class Book { abstract save(): void; }');
  write('app/src/order.controller.ts', 'class Order { constructor() {} }');
  const missing = run(controllers);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /NO_EXAMPLE \{name\}\.controller\.ts/);
  write('src/book.controller.ts', 'class Book { save() {} }');
  const empty = run(controllers);
  assert.equal(empty.status, 1);
  assert.match(empty.stdout, /NO_METHOD order\.controller\.ts/);
});
