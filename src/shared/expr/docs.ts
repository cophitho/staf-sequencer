// Renders docs/expression-functions.md from the function table, so the doc never drifts from the code.
// Regenerate with: UPDATE_EXPR_DOCS=1 npx vitest run src/shared/expr/docs.test.ts
import { ALL_FUNCTIONS, GROUP_ORDER } from './functions';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

export function renderFunctionDocs(): string {
  const lines: string[] = [];
  lines.push('# Expression functions');
  lines.push('');
  lines.push('Generated from `src/shared/expr/functions/*.ts` by `src/shared/expr/docs.ts`. Do not edit by hand.');
  lines.push('Semantics follow NI\'s public TestStand documentation (saved under `NI docs: expr/`).');
  lines.push('Each function has a table-driven case file in `src/shared/expr/cases/<Name>.json`.');
  lines.push('');
  lines.push('## Syntax summary');
  lines.push('');
  lines.push('- Precedence, lowest first: `,` (and `;`); assignment `= += -= *= /= %= &= ^= |= <<= >>=` (right); `? :` (right);');
  lines.push('  `||`; `&&`; `|` `OR`; `^` `XOR`; `&` `AND`; `==` `!=` `<>`; `<` `>` `<=` `>=`; `..` (array ranges); `<<` `>>`;');
  lines.push('  `+` `-`; `*` `/` `%` `MOD`; unary `++` `--` `+` `-` `~` `!` `NOT` `&` (reference) `*` (dereference); postfix `[]` `()` `.` `->`.');
  lines.push('- `^` is bitwise XOR (use `Pow()` for powers). `=` is assignment, never comparison. `AND`, `OR`, `XOR`, `NOT` are bitwise; on Booleans they give Booleans.');
  lines.push('- Constants: `1.23e-4`, `1234`, `0x1234`, `0b1011` (32-bit, held as doubles), `1234i64`, `1234ui64` (exact 64-bit), `True`, `False`,');
  lines.push('  `Nothing`, `PI`, `NAN`, `IND`, `INF`, colour constants such as `tsRed`, strings `"a\\tb"` and unescaped `@"C:\\temp"`, arrays `{1, 2, 3}`.');
  lines.push('- Comments: `// line`, `\' line`, `/* block */`. Names, keywords and functions are case-insensitive.');
  lines.push('- Comparisons: strings compare case-insensitively; a string against a number is converted to a number; non-zero doubles compare to 14 significant digits; `NAN == IND`.');
  lines.push('- Lookups: `Locals.x`, `Locals.arr[2]`, `Locals.grid[1][2]` or `[1, 2]`, `RunState.Sequence.Main["Step Name"]`, `Locals.arr[1..3]`, `Enums.Type.Value`.');
  lines.push('- Assignment converts between types where TestStand does (number to string and back); containers need matching subproperties; arrays resize to the source.');
  lines.push('- `#NoValidation(expr)` turns off edit-time checking for `expr`; a bare `#NoValidation` turns it off for the rest of the expression.');
  lines.push('');
  lines.push('## Functions');
  lines.push('');
  const counts = GROUP_ORDER.map((g) => `${g} ${ALL_FUNCTIONS.filter((f) => f.group === g).length}`).join(', ');
  lines.push(`${ALL_FUNCTIONS.length} functions: ${counts}.`);
  lines.push('');
  lines.push('| Name | Group | Signature | Notes |');
  lines.push('|---|---|---|---|');
  for (const g of GROUP_ORDER) {
    for (const f of ALL_FUNCTIONS.filter((x) => x.group === g).sort((a, b) => a.name.localeCompare(b.name))) {
      const name = f.name === 'NoValidation' ? '#NoValidation' : f.name;
      const aliases = f.aliases?.length ? ` Also: ${f.aliases.join(', ')}.` : '';
      lines.push(`| ${name} | ${g} | \`${cell(f.sig)}\` | ${cell(f.notes + aliases)} |`);
    }
  }
  lines.push('');
  lines.push('## Host hooks (ExprEnv)');
  lines.push('');
  lines.push('Functions that reach outside the property tree call hooks on `ExprEnv`; a missing hook is a run-time error naming the function:');
  lines.push('`CurrentUserHasPrivilege` (currentUserHasPrivilege), `ResStr` (resStr), `FindFile` (findFile), `GetEngine` (getEngine),');
  lines.push('`OutputMessage` (outputMessage), `Switch*` (switching), `Enum` and `Enums.*` (enumValues). `TargetName` uses `targetName` when given.');
  lines.push('Clocks and random numbers use `now`, `engineStartTime` and `random` when given, else the system clock and `Math.random`.');
  lines.push('');
  return lines.join('\n');
}
