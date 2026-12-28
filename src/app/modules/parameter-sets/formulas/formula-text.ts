/** Découpage et contrôle local d'une formule d'assemblage (le serveur refait la validation complète). */
export type FormulaToken = { kind: 'name' | 'number' | 'op'; text: string };
export type FormulaIssue = { key: 'EMPTY' | 'PARENS' | 'UNKNOWN'; name?: string };

const FUNCTIONS = new Set(['min', 'max', 'abs', 'round']);

export function tokenize(expression: string): FormulaToken[] {
  const out: FormulaToken[] = [];
  const re = /\s*([A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?|[-+*/(),])/y;
  let m: RegExpExecArray | null;
  re.lastIndex = 0;
  while ((m = re.exec(expression)) !== null) {
    const t = m[1];
    out.push({ kind: /^[A-Za-z_]/.test(t) ? 'name' : /^\d/.test(t) ? 'number' : 'op', text: t });
    if (re.lastIndex >= expression.length) break;
  }
  return out;
}

export function checkFormula(expression: string, allowedNames: string[]): FormulaIssue[] {
  if (!expression.trim()) return [{ key: 'EMPTY' }];
  const issues: FormulaIssue[] = [];
  let depth = 0;
  for (const ch of expression) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (depth < 0) break;
  }
  if (depth !== 0) issues.push({ key: 'PARENS' });
  const allowed = new Set(allowedNames);
  for (const t of tokenize(expression)) {
    if (t.kind === 'name' && !allowed.has(t.text) && !FUNCTIONS.has(t.text.toLowerCase())
        && !issues.some(i => i.name === t.text)) {
      issues.push({ key: 'UNKNOWN', name: t.text });
    }
  }
  return issues;
}
