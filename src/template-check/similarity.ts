import ts from 'typescript';

// 業務名と値の変更を許容しつつ、呼び出す API と構文の入れ子を比較する。
function structure(root: ts.SourceFile | ts.MethodDeclaration): string[] {
  const tokens: string[] = [];
  function visit(node: ts.Node) {
    if (ts.isImportDeclaration(node)) return;
    const method = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      ? node.expression.name.text : '';
    tokens.push(node.kind + '/' + method);
    const start = tokens.length;
    ts.forEachChild(node, visit);
    if (start !== tokens.length) tokens.push(')');
  }
  ts.forEachChild(root, visit);
  return tokens;
}

type Unit = { path: string; tokens: string[] };

export function comparisonUnits(path: string, source: string, mode: true | 'method' = true): Unit[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  if (mode === true) return [{ path, tokens: structure(file) }];

  const methods: Unit[] = [];
  function collect(node: ts.Node) {
    if (!ts.isClassLike(node)) {
      ts.forEachChild(node, collect);
      return;
    }
    const owner = node.name?.text ?? '<anonymous>';
    for (const member of node.members) {
      if (!ts.isMethodDeclaration(member) || !member.body) continue;
      methods.push({
        path: path + '#' + owner + '.' + member.name.getText(file),
        tokens: structure(member),
      });
    }
  }
  ts.forEachChild(file, collect);
  return methods;
}

export function similarity(a: readonly string[], b: readonly string[]): number {
  const length = Math.max(a.length, b.length);
  if (!length) return 1;
  const row = Uint32Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const above = row[j]!;
      row[j] = Math.min(above + 1, row[j - 1]! + 1, diagonal + Number(a[i - 1] !== b[j - 1]));
      diagonal = above;
    }
  }
  return 1 - row[b.length]! / length;
}
