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
  const run = (patterns = ['{category}/{action}.usecase.ts']) => {
    write('template.config.json', JSON.stringify({
      root: 'src', threshold: 1, patterns, ignore: ['generated/**', '**/*.test.ts'],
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
  const result = run(['{category}/{category}.usecase.ts']);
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
  const result = run(['{category}/{action}.usecase.ts', 'book/{action}.usecase.ts', 'missing.ts']);
  assert.equal(result.status, 2);
  assert.match(result.stderr, /UNMATCHED extra.ts/);
  assert.match(result.stderr, /AMBIGUOUS book\/a.usecase.ts/);
  assert.match(result.stderr, /NO_EXAMPLE missing.ts/);
});
