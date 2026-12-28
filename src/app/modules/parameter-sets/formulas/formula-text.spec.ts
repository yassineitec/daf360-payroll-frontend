import { describe, expect, it } from 'vitest';
import { checkFormula, tokenize } from './formula-text';

describe('formula-text', () => {
  it('splits a formula into names, operators and numbers', () => {
    expect(tokenize('NET - 10 * (IRPP)')).toEqual([
      { kind: 'name', text: 'NET' }, { kind: 'op', text: '-' }, { kind: 'number', text: '10' },
      { kind: 'op', text: '*' }, { kind: 'op', text: '(' }, { kind: 'name', text: 'IRPP' }, { kind: 'op', text: ')' },
    ]);
  });

  it('reports unknown names and unbalanced parentheses', () => {
    const allowed = ['BASE_IMPOSABLE', 'IRPP'];
    expect(checkFormula('BASE_IMPOSABLE - IRPP', allowed)).toEqual([]);
    expect(checkFormula('BASE_IMPOSABLE - FOO', allowed)).toEqual([{ key: 'UNKNOWN', name: 'FOO' }]);
    expect(checkFormula('(BASE_IMPOSABLE - IRPP', allowed)).toEqual([{ key: 'PARENS' }]);
    expect(checkFormula('   ', allowed)).toEqual([{ key: 'EMPTY' }]);
  });

  it('accepts the functions known by the server', () => {
    expect(checkFormula('max(IRPP, 0)', ['IRPP'])).toEqual([]);
  });
});
