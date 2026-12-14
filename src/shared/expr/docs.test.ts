import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderFunctionDocs } from './docs';

const target = join(__dirname, '../../../docs/expression-functions.md');

describe('docs/expression-functions.md', () => {
  it('matches the function table', () => {
    const want = renderFunctionDocs();
    if (process.env.UPDATE_EXPR_DOCS === '1') writeFileSync(target, want);
    expect(existsSync(target), 'run UPDATE_EXPR_DOCS=1 npx vitest run src/shared/expr/docs.test.ts').toBe(true);
    expect(readFileSync(target, 'utf8')).toBe(want);
  });
});
