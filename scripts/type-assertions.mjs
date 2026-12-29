// Type assertions (`as T`) and non-null assertions (`!`) hide a gap between what the type system
// knows and what the code assumes. This check records the assertions that predate it in
// scripts/type-assertions.baseline.json and refuses new ones unless they are listed with a reason
// in scripts/type-assertions.exceptions.json. It scans the five reviewed TypeScript source trees
// (apps/server/src, apps/web/src, packages/contract/src, packages/sdk/src, mobile/src), excluding
// tests, stories, declarations and `as const`. Angle-bracket assertions (`<T>x`) are counted in
// `.ts` files, where they are not JSX. It ignores import/export aliases, JSX text and attributes,
// property names, definite assignment assertions (`x!: T`) and prefix logical negation.
//
// Usage:
//   node scripts/type-assertions.mjs
//   node scripts/type-assertions.mjs --update        regenerate the baseline
//   node scripts/type-assertions.mjs [root] [--baseline file] [--exceptions file]
//
// Baseline entries are keyed by file and by the assertion itself (the type after `as`, or the
// short tail of the expression before `!` such as `row!` or `from[i]!`), with counts, so
// unrelated edits and removals need no baseline edit. Run --update after an approved change that
// removes or intentionally adds assertions; documented exceptions stay out of the baseline in
// scripts/type-assertions.exceptions.json.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

export const SOURCE_TREES = [
  'apps/server/src',
  'apps/web/src',
  'packages/contract/src',
  'packages/sdk/src',
  'mobile/src',
];

const SOURCE = /\.(?:ts|tsx)$/;
const SKIPPED = /(?:\.(?:test|spec|stories)\.(?:ts|tsx)|\.d\.ts)$/;

const RESERVED = new Set(
  (
    'await break case catch class const continue debugger default delete do else enum export ' +
    'extends finally for function if implements import in instanceof interface new ' +
    'package private protected public return switch throw try typeof var void while with yield'
  ).split(' '),
);
const EXPRESSION_ONLY = new Set(
  'break case catch const continue debugger delete do else export for function if instanceof let new return switch throw try var while with'.split(
    ' ',
  ),
);
const REGEX_KEYWORDS = new Set(
  'return typeof case throw in delete void new yield await else do'.split(' '),
);
const TYPE_BOUNDARY = new Set(
  '; , ) ] } : = ? ?? && || + * / % == === != !== <= >= += -= *= /= %= &= |= ^= &&= ||= ??= ** ! . ?. ^ <<'.split(
    ' ',
  ),
);
const MULTI =
  '=== !== **= &&= ||= ??= ... => == != <= >= <<= << && || ?? ?. ++ -- ** += -= *= /= %= &= |= ^='.split(
    ' ',
  );

/// A lexer for the code inside the source trees. Strings, comments, regex literals, JSX tags,
/// JSX text and JSX expression containers are handled so an assertion-like character outside
/// TypeScript code is never counted.
export function tokenize(source, { jsx = false } = {}) {
  const tokens = [];
  let i = 0;
  let pos = 0;
  let lastEnd = 0;
  const n = source.length;
  const push = (kind, raw, value = raw, extra = null) => {
    // `nl` records a line terminator between the previous token and this one, which ASI and the
    // `async` modifier rule of `function` depend on.
    const nl = pos > lastEnd && /[\n\r\u2028\u2029]/.test(source.slice(lastEnd, pos));
    const token = { kind, raw, value, pos, nl, ...extra };
    tokens.push(token);
    lastEnd = i;
    return token;
  };
  const prev = () => tokens.at(-1);

  const skip = () => {
    for (;;) {
      while (i < n && /\s/.test(source[i])) i++;
      if (source[i] === '/' && source[i + 1] === '/') {
        i += 2;
        while (i < n && !/[\n\r\u2028\u2029]/.test(source[i])) i++;
        continue;
      }
      if (source[i] === '/' && source[i + 1] === '*') {
        i += 2;
        while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      break;
    }
  };

  const skipQuoted = (at, quote) => {
    let j = at + 1;
    while (j < n) {
      if (source[j] === '\\') j += 2;
      else if (source[j] === quote) return j + 1;
      else j++;
    }
    return j;
  };

  const skipAngleArgs = () => {
    // i is at '<'; advance past the matching '>', handling strings, comments, arrows and nesting.
    let depth = 0;
    while (i < n) {
      const ch = source[i];
      if (ch === "'" || ch === '"' || ch === '`') {
        i = skipQuoted(i, ch);
        continue;
      }
      if (ch === '/' && source[i + 1] === '/') {
        while (i < n && !/[\n\r\u2028\u2029]/.test(source[i])) i++;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        i += 2;
        while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      if (ch === '=' && source[i + 1] === '>') {
        i += 2;
        continue;
      }
      if (ch === '<') depth++;
      else if (ch === '>') {
        depth--;
        i++;
        if (depth === 0) return true;
        continue;
      }
      i++;
    }
    return false;
  };

  // A `\uXXXX` or `\u{...}` escape may stand anywhere an identifier character may, and its
  // source text stays the identifier's raw name.
  const identEscapeLength = (at) => {
    if (source[at] !== '\\') return 0;
    const rest = source.slice(at);
    const braced = /^\\u\{[0-9a-fA-F]+\}/.exec(rest);
    if (braced) return braced[0].length;
    const fixed = /^\\u[0-9a-fA-F]{4}/.exec(rest);
    return fixed ? fixed[0].length : 0;
  };
  const identStartLength = (at) => identEscapeLength(at) || 1;
  const identStart = () => {
    const ch = source[i];
    return /[A-Za-z_$]/.test(ch) || (ch > '\x7f' && !/\s/.test(ch)) || identEscapeLength(i) > 0;
  };
  const identContinueAt = (at) => {
    const ch = source[at];
    return /[\w$]/.test(ch) || (ch > '\x7f' && !/\s/.test(ch)) || identEscapeLength(at) > 0;
  };

  const jsxAllowed = () => {
    const token = prev();
    if (!token) return true;
    if (token.kind === 'punct') {
      if (token.value === ')') return isControlParen(tokens, tokens.length - 1);
      if (token.value === ']') return false;
      if (token.value === '}') return isBlockBrace(tokens, tokens.length - 1);
      if (['++', '--', '>'].includes(token.value)) return false;
      return true;
    }
    if (token.kind === 'ident') {
      // `obj.default < div` is a comparison: a keyword after `.` or `?.` is a member name.
      if (isMemberName(tokens, tokens.length - 1)) return false;
      return [
        'return',
        'throw',
        'yield',
        'await',
        'case',
        'default',
        'else',
        'do',
        'typeof',
        'void',
        'delete',
        'new',
        'in',
        'of',
        'instanceof',
      ].includes(token.value);
    }
    return false;
  };

  const jsxIdentStart = (ch) => /[A-Za-z_$]/.test(ch ?? '') || (ch > '\x7f' && !/\s/.test(ch));
  const jsxIdentPart = (ch) => /[A-Za-z0-9_$.:-]/.test(ch ?? '') || (ch > '\x7f' && !/\s/.test(ch));

  const jsxCandidate = () => {
    let j = i + 1;
    if (source[j] === '>') return true;
    if (!jsxIdentStart(source[j])) return false;
    while (j < n && jsxIdentPart(source[j])) j++;
    if (source[j] === '<') return true;
    while (j < n && /\s/.test(source[j])) j++;
    if (source[j] === ',' || source[j] === '=') return false;
    if (/^extends\b/.test(source.slice(j, j + 9))) return false;
    return true;
  };

  const jsxExpression = () => {
    let depth = 0;
    while (i < n) {
      skip();
      if (i >= n) return false;
      const ch = source[i];
      if (ch === '}') {
        pos = i;
        i++;
        push('punct', '}');
        if (depth === 0) return true;
        depth--;
        continue;
      }
      if (ch === '{') {
        pos = i;
        i++;
        push('punct', '{');
        depth++;
        continue;
      }
      step();
    }
    return false;
  };

  const jsxChildren = (name, fragment) => {
    while (i < n) {
      const ch = source[i];
      if (ch === '{') {
        pos = i;
        i++;
        push('punct', '{', '{', { jsxExpression: true });
        if (!jsxExpression()) return false;
        continue;
      }
      if (ch === '<') {
        if (source[i + 1] === '/') {
          pos = i;
          i += 2;
          push('punct', '<');
          push('punct', '/');
          while (i < n && /\s/.test(source[i])) i++;
          const start = i;
          while (i < n && jsxIdentPart(source[i])) i++;
          const closeName = source.slice(start, i);
          while (i < n && /\s/.test(source[i])) i++;
          if (i >= n || source[i] !== '>') return false;
          pos = i;
          i++;
          push('punct', '>', '>', { jsxEnd: true });
          return fragment ? closeName === '' : closeName === name;
        }
        if (source[i + 1] === '>' || jsxIdentStart(source[i + 1])) {
          if (!jsxElement()) return false;
          continue;
        }
        i++;
        continue;
      }
      while (i < n && source[i] !== '{' && source[i] !== '<') i++;
    }
    return false;
  };

  const jsxElement = () => {
    pos = i;
    i++;
    push('punct', '<');
    if (source[i] === '>') {
      pos = i;
      i++;
      push('punct', '>');
      return jsxChildren('', true);
    }
    if (!jsxIdentStart(source[i])) return false;
    const start = i;
    while (i < n && jsxIdentPart(source[i])) i++;
    const name = source.slice(start, i);
    pos = start;
    push('ident', name);
    if (source[i] === '<' && !skipAngleArgs()) return false;
    for (;;) {
      skip();
      if (i >= n) return false;
      const ch = source[i];
      if (ch === '/' && source[i + 1] === '>') {
        pos = i;
        i += 2;
        push('punct', '>', '>', { jsxEnd: true });
        return true;
      }
      if (ch === '>') {
        pos = i;
        i++;
        push('punct', '>');
        return jsxChildren(name, false);
      }
      if (ch === '{') {
        pos = i;
        i++;
        push('punct', '{', '{', { jsxExpression: true });
        if (!jsxExpression()) return false;
        continue;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        step();
        continue;
      }
      if (jsxIdentStart(ch)) {
        pos = i;
        const nameStart = i;
        while (
          i < n &&
          (/[\w$:-]/.test(source[i]) || (source[i] > '\x7f' && !/\s/.test(source[i])))
        )
          i++;
        const attr = source.slice(nameStart, i);
        push('ident', attr, attr, { jsxAttr: true });
        continue;
      }
      pos = i;
      i++;
      push('punct', ch);
    }
  };

  const templateExpression = () => {
    let depth = 0;
    while (i < n) {
      skip();
      if (i >= n) return;
      if (source[i] === '}') {
        pos = i;
        i++;
        push('punct', '}');
        if (depth === 0) return;
        depth--;
      } else if (source[i] === '{') {
        pos = i;
        i++;
        push('punct', '{');
        depth++;
      } else {
        step();
      }
    }
  };

  const step = () => {
    skip();
    if (i >= n) return;
    const c = source[i];
    const start = i;
    pos = start;
    if (c === "'" || c === '"') {
      const quote = c;
      i++;
      while (i < n) {
        if (source[i] === '\\') i += 2;
        else if (source[i] === quote) {
          i++;
          break;
        } else i++;
      }
      push('string', source.slice(start, i));
      return;
    }
    if (c === '`') {
      i++;
      while (i < n) {
        if (source[i] === '\\') i += 2;
        else if (source[i] === '`') {
          i++;
          break;
        } else if (source[i] === '$' && source[i + 1] === '{') {
          pos = i;
          i += 2;
          push('punct', '${');
          templateExpression();
        } else i++;
      }
      push('template', source.slice(start, i));
      return;
    }
    if (c === '/') {
      // A newline after a semicolonless declaration starts a new statement, so `/` opens a
      // regex literal there rather than dividing the declaration's type.
      const last = tokens.length - 1;
      const afterDeclaration =
        last >= 0 &&
        /[\n\r\u2028\u2029]/.test(source.slice(lastEnd, i)) &&
        statementEndsAt(tokens, last);
      const regex = afterDeclaration || !endsExpressionToken(tokens, last);
      if (regex) {
        i++;
        let inClass = false;
        while (i < n) {
          const ch = source[i];
          if (ch === '\\') i += 2;
          else if (ch === '[') {
            inClass = true;
            i++;
          } else if (ch === ']') {
            inClass = false;
            i++;
          } else if (ch === '/' && !inClass) {
            i++;
            break;
          } else if (/[\n\r\u2028\u2029]/.test(ch)) break;
          else i++;
        }
        while (i < n && /[a-z]/i.test(source[i])) i++;
        push('regex', source.slice(start, i));
        return;
      }
    }
    if (c === '<' && jsx && jsxAllowed() && jsxCandidate()) {
      const savedI = i;
      const savedPos = pos;
      const savedLength = tokens.length;
      const savedEnd = lastEnd;
      if (jsxElement()) return;
      i = savedI;
      pos = savedPos;
      tokens.length = savedLength;
      lastEnd = savedEnd;
    }
    if (identStart()) {
      i += identStartLength(i);
      while (i < n && identContinueAt(i)) i += identEscapeLength(i) || 1;
      push('ident', source.slice(start, i));
      return;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(source[i + 1] ?? ''))) {
      i++;
      while (i < n) {
        const ch = source[i];
        if (/[\w.]/.test(ch)) {
          i++;
          continue;
        }
        // A signed exponent (`1e-3`, `1e+3`) is part of the numeric literal.
        if ((ch === '+' || ch === '-') && /[eE]/.test(source[i - 1])) {
          i++;
          continue;
        }
        break;
      }
      push('number', source.slice(start, i));
      return;
    }
    // In a type position `>` before `=` closes type parameters or type arguments
    // (`type M<T>={...}`, `let x: Foo<Bar>={}`), not the `>=` comparison operator.
    if (source.startsWith('>=', i) && typeAngleBeforeEquals(tokens)) {
      i++;
      push('punct', '>');
      return;
    }
    for (const op of MULTI) {
      if (source.startsWith(op, i)) {
        i += op.length;
        push('punct', op);
        return;
      }
    }
    i++;
    push('punct', c);
  };

  // A `#!` line at the very start of the file is lexical trivia for the runtime, not TypeScript.
  if (source.startsWith('#!')) {
    while (i < n && !/[\n\r\u2028\u2029]/.test(source[i])) i++;
    if (i < n) {
      if (source[i] === '\r' && source[i + 1] === '\n') i += 2;
      else i += 1;
    }
    pos = i;
    lastEnd = i;
  }
  while (i < n) step();
  return tokens;
}

const isLiteral = (token) =>
  token && ['string', 'number', 'template', 'regex'].includes(token.kind);

const CONTROL_KEYWORDS = new Set(['if', 'while', 'for', 'with', 'switch', 'catch']);

/// Whether the `)` at `close` closes a control statement's condition, after which a `/` starts a
/// regular expression rather than a division.
function isControlParen(tokens, close) {
  const open = openBefore(tokens, close, '(', ')');
  if (open <= 0) return false;
  // A property called `catch` or `with` is a method call, not a control statement.
  if (isMemberName(tokens, open - 1)) return false;
  let before = tokens[open - 1];
  if (before.kind !== 'ident') return false;
  // `for await (...)` is a control statement too.
  if (before.value === 'await' && tokens[open - 2]?.value === 'for') before = tokens[open - 2];
  return CONTROL_KEYWORDS.has(before.value);
}

/// Tokens that can precede a `function` or `class` keyword only when it starts an expression, so
/// its body is an expression value and a following `/` divides it rather than starting a regex.
const BEFORE_EXPRESSION = new Set(
  '= += -= *= /= %= **= &= |= ^= &&= ||= ??= == === != !== < <= > >= << <<= && || ?? + - * / % ** & | ^ ~ ! ++ -- => , ( [ : ? ${ ... as satisfies in instanceof of extends return throw case typeof void delete new await yield'.split(
    ' ',
  ),
);

/// The index of the `function` keyword owning the parameter list that starts at `open`, across
/// `async`, `*` and the optional name, or -1 when the `)` does not belong to a function.
function functionKeyword(tokens, open) {
  const params = openBefore(tokens, open, '(', ')');
  if (params < 0) return -1;
  let j = params - 1;
  if (tokens[j]?.value === '>') {
    let depth = 0;
    let found = false;
    for (let k = j; k >= 0; k--) {
      if (tokens[k].value === '>') depth++;
      else if (tokens[k].value === '<') {
        depth--;
        if (depth === 0) {
          j = k - 1;
          found = true;
          break;
        }
      }
    }
    if (!found) return -1;
  }
  if (tokens[j]?.value === '*') j--;
  else if (tokens[j]?.kind === 'ident' && tokens[j].value !== 'function') {
    if (tokens[j - 1]?.value === '*') j -= 2;
    else if (tokens[j - 1]?.value === 'function') j -= 1;
    else return -1;
  }
  return tokens[j]?.value === 'function' ? j : -1;
}

/// Whether the `}` at `close` ends a statement or declaration block, after which a `/` starts a
/// regular expression rather than a division of an object literal.
function isBlockBrace(tokens, close) {
  const open = openBefore(tokens, close, '{', '}');
  return open >= 0 && isBlockOpen(tokens, open);
}

/// Whether the `{` at `open` opens a statement or declaration block, judged by what precedes
/// it, so a caller that has not yet seen its `}` can still classify it.
function isBlockOpen(tokens, open) {
  if (tokens[open]?.value !== '{') return false;
  const before = tokens[open - 1];
  if (!before) return true;
  const owner = classKeyword(tokens, open);
  if (owner >= 0) return !expressionPredecessor(tokens, owner - 1);
  if (declarationBrace(tokens, open)) return true;
  // A function body after a return type, which can end in an identifier, `)`, `>`, `]` or `}`.
  const returnTyped = functionBodyBefore(tokens, open);
  if (returnTyped >= 0) return !functionIsExpression(tokens, returnTyped);
  if (before.kind === 'punct') {
    // A JSX expression container `{...}` holds an expression, so a function or class body
    // opening right after it is an expression body.
    if (before.jsxExpression) return false;
    if (before.value === ':')
      return isLabelColon(tokens, open - 1) || isCaseColon(tokens, open - 1);
    if (before.value === ')') {
      const fn = functionKeyword(tokens, open - 1);
      if (fn >= 0 && functionIsExpression(tokens, fn)) return false;
      return true;
    }
    return (
      before.value === '=>' || before.value === ';' || before.value === '{' || before.value === '}'
    );
  }
  if (before.kind !== 'ident') return false;
  if (['else', 'try', 'finally', 'do', 'catch'].includes(before.value)) return true;
  // A function declaration with a return type: the body opens after the return type.
  const fn = functionBodyBefore(tokens, open);
  return fn >= 0 && !functionIsExpression(tokens, fn);
}

/// Whether the `function` keyword at `fn` starts an expression (`const f = function () {}`)
/// rather than a declaration, so its body is an expression and a following `/` divides.
/// `async` modifies `function` only without a line terminator between them.
function functionIsExpression(tokens, fn) {
  const at = tokens[fn - 1]?.value === 'async' && !tokens[fn].nl ? fn - 2 : fn - 1;
  return expressionPredecessor(tokens, at);
}

/// Whether the token at `at` introduces an expression (so the following `function` or `class`
/// is an expression): an operator or keyword from `BEFORE_EXPRESSION`, a JSX expression
/// container's `{`, or a spread `...`. `return` and `yield` followed by a line terminator end
/// their statement instead (ASI), so `return\nfunction f() {}` is a declaration.
function expressionPredecessor(tokens, at) {
  const token = tokens[at];
  if (!token) return false;
  if (token.jsxExpression) return true;
  if (token.value === ':' && (isCaseColon(tokens, at) || isLabelColon(tokens, at))) return false;
  if (!BEFORE_EXPRESSION.has(token.value)) return false;
  if ((token.value === 'return' || token.value === 'yield') && tokens[at + 1]?.nl) return false;
  return true;
}

/// The `function` keyword of the declaration whose return type ends at the `{` of the body at
/// `open`, or -1. Walks back over the return type to its `:`, which must follow the parameter
/// list's `)`.
function functionBodyBefore(tokens, open) {
  let depth = 0;
  let angles = 0;
  for (let j = open - 1; j >= 0; j--) {
    const token = tokens[j];
    if (['string', 'number', 'template', 'regex'].includes(token.kind)) continue;
    if (token.kind === 'ident') {
      if (depth === 0 && angles === 0 && ['return', 'throw', 'case', 'yield'].includes(token.value))
        return -1;
      continue;
    }
    if (token.kind !== 'punct') return -1;
    const value = token.value;
    if (value === ')' || value === ']' || value === '}') depth++;
    else if (value === '(' || value === '[' || value === '{' || value === '${') {
      if (depth === 0) return -1;
      depth--;
    } else if (value === '>') angles++;
    else if (value === '<') {
      if (angles === 0) return -1;
      angles--;
    } else if (depth === 0 && angles === 0) {
      if (value === ':') {
        return tokens[j - 1]?.value === ')' ? functionKeyword(tokens, j - 1) : -1;
      }
      if ([';', '=', ',', '&&', '||', '??', '?'].includes(value)) return -1;
    }
  }
  return -1;
}

/// Whether the `:` at `colon` follows a statement label (`label: { ... }`, `outer: inner: { ... }`),
/// so the `{` after it is a block rather than an object-literal property value.
function isLabelColon(tokens, colon) {
  const name = tokens[colon - 1];
  if (name?.kind !== 'ident' || RESERVED.has(name.value)) return false;
  return startsStatement(tokens, colon - 1);
}

/// The `{` that encloses the token at `at`, or -1 at the top level.
function enclosingBrace(tokens, at) {
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  for (let j = at - 1; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    if (value === ')' || value === ']' || value === '}') {
      if (value === ')') parens++;
      else if (value === ']') brackets++;
      else braces++;
    } else if (value === '(' || value === '[') {
      if (parens + brackets + braces === 0) return -1;
      if (value === '(') parens--;
      else brackets--;
    } else if (value === '{') {
      if (braces > 0) braces--;
      else if (parens === 0 && brackets === 0) return j;
    }
  }
  return -1;
}

/// Whether the `:` at `colon` ends a switch `case` or `default` clause, so the `{` after it is a
/// block rather than an object-literal property value.
function isCaseColon(tokens, colon) {
  let depth = 0;
  let ternaries = 0;
  for (let j = colon - 1; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind === 'punct') {
      if (token.value === ')' || token.value === ']' || token.value === '}') depth++;
      else if (
        token.value === '(' ||
        token.value === '[' ||
        token.value === '{' ||
        token.value === '${'
      ) {
        if (depth === 0) return false;
        depth--;
      } else if (depth === 0 && token.value === ';') return false;
      // A ternary `:` in the case expression matches its `?`; the colon that ends the clause
      // is the first one with no `?` left to pair with.
      else if (depth === 0 && token.value === ':') ternaries++;
      else if (depth === 0 && token.value === '?') {
        if (ternaries === 0) return false;
        ternaries--;
      }
      continue;
    }
    if (depth > 0 || token.kind !== 'ident' || isMemberName(tokens, j)) continue;
    if (token.value === 'case' || token.value === 'default') {
      // A `default:`/`case:` property key inside an object literal is not a switch clause.
      const brace = enclosingBrace(tokens, j);
      return brace >= 0 && isBlockOpen(tokens, brace);
    }
    // `import("m").T` in a case test is an import type or dynamic import, not a statement.
    if (token.value === 'import' && tokens[j + 1]?.value === '(') continue;
    if (token.value === 'function' || token.value === 'class') {
      // A function or class expression inside the case test (`case c ? function () {} : b:`)
      // continues the scan; a declaration after the clause colon or a statement boundary ends it.
      const expression =
        token.value === 'function'
          ? functionIsExpression(tokens, j)
          : expressionPredecessor(tokens, j - 1);
      if (expression) continue;
      return false;
    }
    if (STATEMENT_KEYWORDS.has(token.value)) return false;
  }
  return false;
}

/// Keywords that begin a statement, so a `case` clause scan backwards stops at them.
const STATEMENT_KEYWORDS = new Set(
  'return throw const let var if for while do switch try break continue import export class function'.split(
    ' ',
  ),
);

/// Whether the ident at `name` begins a statement: the token before it ends an earlier statement,
/// opens a block or type body, closes a control header, or ends a line after an expression (ASI).
/// An operator, `,`, `[`, `(` or `?` before it continues an expression, so it is not a label.
function startsStatement(tokens, name) {
  const prev = tokens[name - 1];
  if (!prev) return true;
  if (prev.kind === 'punct') {
    const value = prev.value;
    if (value === ';') return true;
    if (value === '}') return isBlockBrace(tokens, name - 1);
    if (value === '{') return isBlockOpen(tokens, name - 1);
    if (value === ')') return isControlParen(tokens, name - 1);
    if (value === ':') return isLabelColon(tokens, name - 1);
  } else if (prev.kind === 'ident' && ['else', 'do'].includes(prev.value)) {
    return true;
  }
  return Boolean(tokens[name].nl) && endsExpression(tokens, name - 1);
}

/// Modifiers that may precede an `interface`, `enum`, `namespace`, `module` or `type`
/// declaration, whose body `}` ends a statement like a class or function declaration.
const DECLARATION_MODIFIERS = new Set(['export', 'default', 'declare', 'abstract', 'const']);

/// Whether the `{` at `open` is the body of an `interface`, `enum`, `namespace`, `module` or
/// `type` declaration, so its closing `}` ends a statement rather than an object expression.
function declarationBrace(tokens, open) {
  let parens = 0;
  let brackets = 0;
  let start = 0;
  let j = open - 1;
  for (; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    if (value === ')') parens++;
    else if (value === '(') {
      if (parens === 0) {
        start = j + 1;
        break;
      }
      parens--;
    } else if (value === ']') brackets++;
    else if (value === '[') {
      if (brackets === 0) {
        start = j + 1;
        break;
      }
      brackets--;
    } else if (parens === 0 && brackets === 0 && [';', '{', '}'].includes(value)) {
      start = j + 1;
      break;
    }
  }
  let k = start;
  while (tokens[k]?.kind === 'ident' && DECLARATION_MODIFIERS.has(tokens[k].value)) k++;
  const keyword = tokens[k];
  if (keyword?.kind !== 'ident' || isMemberName(tokens, k)) return false;
  const name = tokens[k + 1];
  if (keyword.value === 'type') {
    return name?.kind === 'ident' && ['=', '<'].includes(tokens[k + 2]?.value);
  }
  if (keyword.value === 'global') return k + 1 === open;
  if (!['interface', 'enum', 'namespace', 'module'].includes(keyword.value)) return false;
  return name?.kind === 'ident' || name?.kind === 'string';
}

/// Statement-starting keywords that cannot appear at the top level of a class heritage
/// expression, so an earlier statement is never searched through for a `class` keyword.
const NOT_IN_HERITAGE = new Set(
  'if for while do switch try catch finally function class const let var return throw else case break continue import export with debugger'.split(
    ' ',
  ),
);

/// The index of the `class` keyword whose body opens at `open`, across the optional name and
/// `extends` clause, or -1 when the `{` does not belong to a class. Only the class head between
/// `class` and `{` is accepted; an earlier statement is never crossed.
function classKeyword(tokens, open) {
  let depth = 0;
  for (let j = open - 1; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind === 'punct') {
      if (token.value === ')' || token.value === ']' || token.value === '}') depth++;
      else if (token.value === '(' || token.value === '[' || token.value === '{') {
        if (depth === 0) return -1;
        depth--;
      } else if (depth === 0 && token.value === ';') return -1;
      continue;
    }
    if (depth > 0) continue;
    if (token.kind !== 'ident') return -1;
    // A reserved word after `.` or `?.` is an IdentifierName, not a keyword.
    if (isMemberName(tokens, j)) continue;
    if (token.value === 'class') return classHead(tokens, j, open) ? j : -1;
    if (NOT_IN_HERITAGE.has(token.value)) return -1;
  }
  return -1;
}

/// Whether the ident at `at` is a property name after `.`, `?.` or a private `#` rather than a
/// keyword.
function isMemberName(tokens, at) {
  return ['.', '?.', '#'].includes(tokens[at - 1]?.value);
}

/// Skips a balanced type-parameter list `<...>` starting at `j` up to `open`, returning the token
/// after it, or -1 when it is not balanced before `open`.
function skipTypeParameters(tokens, j, open) {
  if (j >= open || tokens[j].value !== '<') return j;
  let depth = 0;
  for (; j < open; j++) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    if (token.value === '<') depth++;
    else if (token.value === '>') {
      depth--;
      if (depth === 0) return j + 1;
    } else if (depth === 0 && (token.value === ';' || token.value === '{' || token.value === '}')) {
      return -1;
    }
  }
  return -1;
}

/// Whether the tokens between the `class` keyword at `at` and the body `{` at `open` are an
/// optional name, an optional type-parameter list, an optional `extends` clause and an optional
/// `implements` clause, in that order, with nothing else.
function classHead(tokens, at, open) {
  let j = at + 1;
  if (j < open && tokens[j].kind === 'ident') {
    if (['extends', 'implements'].includes(tokens[j].value)) {
      // anonymous class: the keyword starts the heritage clause
    } else if (NOT_IN_HERITAGE.has(tokens[j].value)) return false;
    else j++;
  }
  const named = skipTypeParameters(tokens, j, open);
  if (named < 0) return false;
  j = named;
  if (j === open) return true;
  if (tokens[j].kind === 'ident' && tokens[j].value === 'extends') {
    j++;
    const start = j;
    let depth = 0;
    let angle = 0;
    while (j < open) {
      const token = tokens[j];
      if (token.kind === 'punct') {
        if (token.value === '(' || token.value === '[' || token.value === '{') depth++;
        else if (token.value === ')' || token.value === ']' || token.value === '}') {
          depth--;
          if (depth < 0) return false;
        } else if (depth === 0 && token.value === '<') angle++;
        else if (depth === 0 && token.value === '>') {
          angle--;
          if (angle < 0) return false;
        } else if (depth === 0 && angle === 0 && (token.value === ';' || token.value === ',')) {
          return false;
        }
      } else if (depth === 0 && angle === 0 && token.kind === 'ident' && !isMemberName(tokens, j)) {
        if (token.value === 'implements') break;
        if (NOT_IN_HERITAGE.has(token.value)) return false;
      }
      j++;
    }
    if (j === start || depth !== 0 || angle !== 0) return false;
  }
  if (j < open) {
    if (tokens[j].kind !== 'ident' || tokens[j].value !== 'implements') return false;
    j++;
    if (j === open) return false;
    let angle = 0;
    for (; j < open; j++) {
      const token = tokens[j];
      if (token.kind === 'punct') {
        if (token.value === '<') angle++;
        else if (token.value === '>') {
          angle--;
          if (angle < 0) return false;
        } else if (angle === 0 && !'.,?:()[]{}|&'.includes(token.value)) return false;
      } else if (
        token.kind === 'ident' &&
        !isMemberName(tokens, j) &&
        NOT_IN_HERITAGE.has(token.value)
      ) {
        return false;
      }
    }
    if (angle !== 0) return false;
  }
  return j === open;
}

/// A token that can end an expression without the assertion sitting in a declaration name or a
/// prefix operator's operand.
function endsExpression(tokens, at) {
  const token = tokens[at];
  if (!token) return false;
  if (isLiteral(token)) return true;
  if (token.kind === 'punct') {
    if ([')', ']', '}'].includes(token.value)) return true;
    if (token.value === '>') return token.jsxEnd === true || closesInstantiation(tokens, at);
    if ((token.value === '++' || token.value === '--') && endsExpression(tokens, at - 1)) {
      return true;
    }
    if (token.value === '!' && !token.nl && isPostfixBang(tokens, at)) return true;
    return false;
  }
  if (token.kind !== 'ident') return false;
  // `for (const value of !condition ? a : b)`: the `of` keyword ends the binding, not an
  // expression, so a following `!` is prefix negation.
  if (token.value === 'of' && forOfHeader(tokens, at)) return false;
  // `let` is a contextual keyword usable as a binding name (`for (let as of [1])`): a non-member
  // `let` starts a declaration rather than ending an expression.
  if (token.value === 'let') return ['.', '?.', '#'].includes(tokens[at - 1]?.value);
  if (token.value === 'const' && tokens[at - 1]?.value === 'as') return true;
  // `v as void as unknown`, `v as string | void as unknown`, `v as () => void as unknown`: a
  // `void` type ends an assertion like any other type, however the type ends with it.
  if (token.value === 'void' && tokens[at + 1]?.value === 'as') return true;
  if (RESERVED.has(token.value)) {
    return ['.', '?.', '#'].includes(tokens[at - 1]?.value);
  }
  return true;
}

/// Whether the `!` at `bang` begins a run of `!`s that is prefix logical negation: the token
/// after the run sits on the same line and starts an operand rather than an operator, call/index
/// continuation or terminator. `a < b > !c` is a comparison, not an instantiation assertion.
function bangRunIsPrefix(tokens, bang) {
  let j = bang;
  while (tokens[j]?.value === '!') j++;
  const next = tokens[j];
  if (!next || next.nl) return false;
  if (next.kind === 'ident') {
    return !['as', 'satisfies', 'in', 'instanceof', 'of', 'else', 'case', 'default'].includes(
      next.value,
    );
  }
  if (isLiteral(next)) return true;
  return (
    next.kind === 'punct' &&
    ['(', '[', '{', '<', '!', '~', '+', '-', '++', '--'].includes(next.value)
  );
}

/// Whether the `>` at `gt` closes an instantiation expression's type arguments (`identity<T>`),
/// whose result is an expression an assertion can follow.
function closesInstantiation(tokens, gt) {
  // `a < b > !c` / `a < b > !!c` / `a < (b + 1) > !c`: a `>` followed by prefix negation is a
  // relational comparison, never an instantiation whose result is then asserted.
  if (tokens[gt + 1]?.value === '!' && bangRunIsPrefix(tokens, gt + 1)) return false;
  let angles = 0;
  let groups = 0;
  for (let j = gt; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    if (value === ')' || value === ']' || value === '}') groups++;
    else if (value === '(' || value === '[' || value === '{' || value === '${') {
      if (groups === 0) return false;
      groups--;
    } else if (groups === 0 && (value === ';' || value === '=')) {
      return false;
    } else if (groups === 0 && value === '>') {
      angles++;
    } else if (groups === 0 && value === '<') {
      angles--;
      if (angles === 0) {
        const callee = tokens[j - 1];
        if (!callee) return false;
        // `if (c) <string><any>value`: a `<` at an expression start opens another assertion,
        // not type arguments on the previous one.
        if (!endsExpressionToken(tokens, j - 1)) return false;
        if (callee.kind === 'ident') {
          return !RESERVED.has(callee.value) || ['.', '?.', '#'].includes(tokens[j - 2]?.value);
        }
        return [')', ']', '>'].includes(callee.value);
      }
      if (angles < 0) return false;
    }
  }
  return false;
}

/// Whether the `of` at `at` is the `for (... of ...)` keyword rather than an ordinary
/// identifier, judged by the innermost enclosing `(` belonging to a `for` or `for await` header
/// whose binding before `of` holds no assignment, separator or earlier `of`.
function forOfHeader(tokens, at) {
  let depth = 0;
  let open = -1;
  for (let j = at - 1; j >= 0; j--) {
    if (tokens[j].kind !== 'punct') continue;
    const value = tokens[j].value;
    if (value === ')') depth++;
    else if (value === '(') {
      if (depth === 0) {
        open = j;
        break;
      }
      depth--;
    }
  }
  if (open < 0) return false;
  let owner = open - 1;
  if (tokens[owner]?.value === 'await') owner--;
  if (tokens[owner]?.kind !== 'ident' || tokens[owner].value !== 'for') return false;
  if (isMemberName(tokens, owner)) return false;
  let groups = 0;
  for (let j = open + 1; j < at; j++) {
    const token = tokens[j];
    if (token.kind === 'punct') {
      if (token.value === '(' || token.value === '[' || token.value === '{') groups++;
      else if (token.value === ')' || token.value === ']' || token.value === '}') groups--;
      else if (groups === 0 && ['=', ';', ','].includes(token.value)) return false;
    } else if (groups === 0 && token.kind === 'ident' && token.value === 'of') {
      return false;
    }
  }
  return groups === 0;
}

/// Whether the token at `at` can end an expression, so a following `/` divides it and a following
/// `!` is a postfix non-null assertion. Control parentheses and block braces end statements, not
/// expressions, so a `/` after them starts a regular expression.
function endsExpressionToken(tokens, at) {
  const token = tokens[at];
  if (!token) return false;
  if (isLiteral(token)) return true;
  if (token.kind === 'ident') {
    if (isMemberName(tokens, at)) return true;
    // A completed `as const` assertion ends an expression (`4 as const / 2` divides).
    if (token.value === 'const' && tokens[at - 1]?.value === 'as') return true;
    // A completed `as void` type ends an assertion (`v as void / 2` divides, `(v as void) / 2`).
    if (token.value === 'void' && voidTypeEnd(tokens, at)) return true;
    // `of` is a contextual keyword: after a `for` header's binding it introduces the
    // iterable, so `/` starts a regex; as an ordinary identifier it ends an expression.
    if (token.value === 'of' && forOfHeader(tokens, at)) return false;
    return !RESERVED.has(token.value) && !REGEX_KEYWORDS.has(token.value);
  }
  if (token.kind !== 'punct') return false;
  if (token.value === ')') return !isControlParen(tokens, at);
  if (token.value === ']') return true;
  if (token.value === '}') return !isBlockBrace(tokens, at);
  if (token.value === '>') return token.jsxEnd === true || closesInstantiation(tokens, at);
  if (token.value === '++' || token.value === '--') return true;
  if (token.value === '!') return isPostfixBang(tokens, at);
  return false;
}

/// Whether the `void` at `at` is the last token of an asserted type (`v as void`, `v as string |
/// void`, `v as () => void`), which ends the assertion's expression for the `/` lexer decision.
function voidTypeEnd(tokens, at) {
  if (tokens[at]?.value !== 'void') return false;
  if (tokens[at - 1]?.value === 'as' || tokens[at - 1]?.value === '.') return true;
  let depth = 0;
  let angles = 0;
  for (let j = at - 1; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind === 'punct') {
      const value = token.value;
      if (value === ')' || value === ']' || value === '}') depth++;
      else if (value === '(' || value === '[' || value === '{') {
        if (depth === 0) return false;
        depth--;
      } else if (value === '>') angles++;
      else if (value === '<') {
        if (angles === 0) return false;
        angles--;
      } else if (depth > 0 || angles > 0) continue;
      else if (!['|', '&', '.', '=>'].includes(value)) return false;
      continue;
    }
    if (depth > 0 || angles > 0) continue;
    if (token.kind === 'ident' && token.value === 'as') return true;
    if (token.kind !== 'ident' && !['string', 'number', 'template'].includes(token.kind)) {
      return false;
    }
  }
  return false;
}

function isPostfixBang(tokens, at) {
  // A `!` that starts a line is a prefix negation of the next statement, not postfix.
  return tokens[at]?.value === '!' && !tokens[at].nl && endsExpressionToken(tokens, at - 1);
}

function startsType(token) {
  if (!token) return false;
  if (isLiteral(token)) return true;
  if (token.kind === 'ident') return token.value !== 'const';
  return token.kind === 'punct' && ['(', '[', '{', '<', '-', '|', '&', '${'].includes(token.value);
}

/// Whether the `{` before `at` is an import/export clause, where `as` renames a binding.
function importClause(tokens, brace) {
  const at = (offset) => tokens[brace - offset]?.value;
  if (at(1) === 'import' || at(1) === 'export') return true;
  if (at(1) === 'type' && ['import', 'export'].includes(at(2))) return true;
  if (at(1) === ',') {
    let offset = 2;
    if (tokens[brace - offset]?.kind === 'ident') offset++;
    if (tokens[brace - offset]?.value === 'import') return true;
    return (
      tokens[brace - offset]?.value === 'type' && tokens[brace - offset - 1]?.value === 'import'
    );
  }
  return false;
}

/// The index of the opener matching the closer at `close` (one of `)`, `]`, `}` or `>`), or -1.
function matchingOpen(tokens, close, opening, closing) {
  let depth = 0;
  for (let j = close; j >= 0; j--) {
    if (tokens[j].value === closing) depth++;
    else if (
      tokens[j].value === opening ||
      (opening === '{' && closing === '}' && tokens[j].value === '${')
    ) {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/// Whether the token at `index` sits in a type position (a type alias, annotation, type
/// argument, heritage clause or another type literal) rather than in an expression.
function inTypePosition(tokens, index, enclosing, depth = 0) {
  if (depth > 8) return false;
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let angles = 0;
  for (let j = index; j >= 0; j--) {
    const token = tokens[j];
    const value = token.value;
    const nested = parens + brackets + braces + angles;
    if (token.kind === 'punct') {
      if (value === ')') parens++;
      else if (value === ']') brackets++;
      else if (value === '}') braces++;
      else if (value === '>') angles++;
      else if (value === '(') {
        if (parens === 0) return inTypePosition(tokens, j - 1, enclosing, depth + 1);
        parens--;
      } else if (value === '[') {
        if (brackets === 0) return inTypePosition(tokens, j - 1, enclosing, depth + 1);
        brackets--;
      } else if (value === '{') {
        if (braces === 0) return isTypeBrace(tokens, j, enclosing);
        braces--;
      } else if (value === '<') {
        if (angles === 0) return inTypePosition(tokens, j - 1, enclosing, depth + 1);
        angles--;
      } else if (nested === 0) {
        if (value === '=') return typeAliasHead(tokens, j);
        if (value === ':') return colonIsType(tokens, j, enclosing);
        if (value === '=>') return arrowReturnIsType(tokens, j, enclosing, depth);
        // A conditional type's `?` continues its type (`T extends A ? U extends B ? { ... }`).
        if (value === '?' && conditionalTypeQuestion(tokens, j)) continue;
        if ([';', '?', '+', '-', '*', '/', '||', '&&', '??', '+=', '-='].includes(value)) {
          return false;
        }
      }
    } else if (nested === 0 && token.kind === 'ident') {
      if (['as', 'satisfies', 'keyof', 'typeof', 'infer'].includes(value)) return true;
      if (
        [
          'return',
          'throw',
          'new',
          'await',
          'yield',
          'case',
          'default',
          'const',
          'let',
          'var',
          'function',
          'class',
          'while',
          'if',
          'for',
          'switch',
          'do',
          'else',
        ].includes(value)
      ) {
        return false;
      }
    }
  }
  return false;
}

/// The type after `=>` at `arrow` belongs to a type when the arrow itself is a function type.
function arrowReturnIsType(tokens, arrow, enclosing, depth) {
  let k = arrow - 1;
  if (tokens[k]?.value === ')') {
    const open = matchingOpen(tokens, k, '(', ')');
    if (open < 0) return false;
    k = open - 1;
  } else if (tokens[k]?.kind === 'ident') {
    k--;
  }
  if (tokens[k]?.value === '>') {
    const open = matchingOpen(tokens, k, '<', '>');
    if (open < 0) return false;
    k = open - 1;
  }
  if (k < 0) return false;
  return inTypePosition(tokens, k, enclosing, depth + 1);
}

/// Whether the `{` at `brace` opens a type literal, interface body or mapped type rather than
/// a block or object literal.
function isTypeBrace(tokens, brace, enclosing) {
  if (brace < 1) return false;
  const prev = tokens[brace - 1];
  if (prev.kind === 'ident') {
    if (['as', 'satisfies', 'keyof', 'typeof', 'infer', 'extends', 'is'].includes(prev.value)) {
      return true;
    }
    return interfaceHead(tokens, brace) || classKeyword(tokens, brace) >= 0;
  }
  if (prev.kind !== 'punct') return false;
  switch (prev.value) {
    case '=':
      return typeAliasHead(tokens, brace - 1) || typeParameterDefault(tokens, brace - 1);
    case ':':
      return colonIsType(tokens, brace - 1, enclosing);
    case '|':
    case '&':
    case '?':
      return inTypePosition(tokens, brace - 2, enclosing, 1);
    case '>':
      return interfaceHead(tokens, brace) || inTypePosition(tokens, brace - 1, enclosing, 1);
    case '<':
    case ',':
    case '(':
    case '[':
      return inTypePosition(tokens, brace - 2, enclosing, 1);
    case '=>':
      return arrowReturnIsType(tokens, brace - 1, enclosing, 0);
    default:
      return false;
  }
}

/// Whether a `type <name>[<...>] =` head ends at the `=` at `eq`.
function typeAliasHead(tokens, eq) {
  let j = eq - 1;
  if (tokens[j]?.value === '>') {
    const open = matchingOpen(tokens, j, '<', '>');
    if (open < 0) return false;
    j = open - 1;
  }
  if (tokens[j]?.kind !== 'ident') return false;
  j--;
  if (tokens[j]?.value !== 'type') return false;
  const before = tokens[j - 1];
  if (!before) return true;
  if (
    [';', '{', '}', 'export', 'declare', 'default', 'namespace', 'module'].includes(before.value)
  ) {
    return true;
  }
  // A semicolonless `type` alias starts on a new line after its previous statement.
  return Boolean(tokens[j].nl);
}

/// Whether the `=` at `eq` sets a type parameter's default (`type T<X = { ... }>`), so the `{`
/// after it opens a type literal rather than an initializer.
function typeParameterDefault(tokens, eq) {
  let angles = 0;
  let j = eq - 1;
  for (; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    if (token.value === '>') angles++;
    else if (token.value === '<') {
      if (angles === 0) break;
      angles--;
    } else if (angles === 0 && [';', '{', '}', '=>'].includes(token.value)) return false;
  }
  if (j < 1) return false;
  let k = j - 1;
  if (
    tokens[k]?.kind === 'ident' &&
    !['type', 'interface', 'class', 'function'].includes(tokens[k].value)
  ) {
    k--;
  }
  return (
    tokens[k]?.kind === 'ident' &&
    ['type', 'interface', 'class', 'function'].includes(tokens[k].value)
  );
}

/// Whether the `interface <name> ... {` head owns the `{` at `brace`.
function interfaceHead(tokens, brace) {
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let angles = 0;
  for (let j = brace - 1; j >= 0; j--) {
    const token = tokens[j];
    const nested = parens + brackets + braces + angles;
    if (token.kind === 'punct') {
      const value = token.value;
      if (value === ')') parens++;
      else if (value === '(') {
        if (parens === 0) return false;
        parens--;
      } else if (value === ']') brackets++;
      else if (value === '[') {
        if (brackets === 0) return false;
        brackets--;
      } else if (value === '}') braces++;
      else if (value === '{') {
        if (braces === 0) return false;
        braces--;
      } else if (value === '>') angles++;
      else if (value === '<') {
        if (angles === 0) return false;
        angles--;
      } else if (nested === 0 && [';', '=', '=>', '?', '??', '||', '&&'].includes(value)) {
        return false;
      }
    } else if (nested === 0 && token.kind === 'ident') {
      if (token.value === 'interface') return true;
      if (
        [
          'class',
          'type',
          'enum',
          'namespace',
          'module',
          'function',
          'const',
          'let',
          'var',
          'return',
          'new',
        ].includes(token.value)
      ) {
        return false;
      }
    }
  }
  return false;
}

/// Whether the ternary-style `:` at `colon` is a conditional type's false branch
/// (`T extends string ? never : { ... }`), whose braces are a type rather than an expression.
function conditionalTypeColon(tokens, colon) {
  const question = ternaryQuestionBefore(tokens, colon);
  return question >= 0 && conditionalTypeQuestion(tokens, question);
}

/// The index of the unmatched `?` before `at` at the same nesting depth, or -1 when a
/// statement boundary intervenes. A nested `:` pairs with a `?` further back
/// (`a ? b ? c : row! : other`), so only the first unpaired `?` counts.
function ternaryQuestionBefore(tokens, at) {
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let colons = 0;
  for (let j = at - 1; j >= 0; j--) {
    const value = tokens[j].value;
    if (value === ')') parens++;
    else if (value === '(') {
      if (parens === 0) return -1;
      parens--;
    } else if (value === ']') brackets++;
    else if (value === '[') {
      if (brackets === 0) return -1;
      brackets--;
    } else if (value === '}') braces++;
    else if (value === '{') {
      if (braces === 0) return -1;
      braces--;
    }
    if (parens + brackets + braces > 0) continue;
    if (value === ':') {
      colons++;
      continue;
    }
    if (value === '?') {
      if (colons === 0) return j;
      colons--;
      continue;
    }
    if ([';', ',', 'return', 'case'].includes(value)) return -1;
  }
  return -1;
}

/// Whether the `?` at `q` starts a conditional type: an `extends` keyword precedes it at the
/// same nesting level (`T extends string ? ... : ...`).
function conditionalTypeQuestion(tokens, q) {
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  for (let j = q - 1; j >= 0; j--) {
    const token = tokens[j];
    const value = token.value;
    if (token.kind === 'punct') {
      if (value === ')') parens++;
      else if (value === '(') {
        if (parens === 0) return false;
        parens--;
      } else if (value === ']') brackets++;
      else if (value === '[') {
        if (brackets === 0) return false;
        brackets--;
      } else if (value === '}') braces++;
      else if (value === '{') {
        if (braces === 0) return false;
        braces--;
      } else if (parens + brackets + braces === 0 && [';', ',', '=', '=>', ':'].includes(value)) {
        return false;
      }
      continue;
    }
    if (parens + brackets + braces > 0) continue;
    if (token.kind === 'ident' && token.value === 'extends' && !isMemberName(tokens, j))
      return true;
    if (
      token.kind === 'ident' &&
      [
        'return',
        'const',
        'let',
        'var',
        'if',
        'for',
        'while',
        'switch',
        'case',
        'function',
        'class',
      ].includes(token.value)
    ) {
      return false;
    }
  }
  return false;
}

/// Whether the `:` at `colon` (directly before a `{`) starts a type annotation rather than an
/// object-literal property value or a ternary branch. The nearest unmatched opener says what
/// owns the annotation: parentheses are parameter lists, top-level is a declaration, and a
/// brace is a type only when it is itself a type body.
function colonIsType(tokens, colon, enclosing) {
  const prev = tokens[colon - 1];
  if (!prev) return false;
  if (prev.value === '?') return true; // an optional parameter or property
  if (ternaryBefore(tokens, colon) && !conditionalTypeColon(tokens, colon)) return false;
  if (labelColon(tokens, colon, enclosing)) return false;
  if (prev.kind === 'punct' && prev.value === ')') return true;
  if (prev.kind === 'punct' && prev.value === ']') {
    const open = matchingOpen(tokens, colon - 1, '[', ']');
    const owner = open >= 0 ? tokens[open - 1] : null;
    if (owner && ['{', ',', ';', '('].includes(owner.value)) {
      const brace = owner.value === '{' ? open - 1 : (enclosing[colon] ?? -1);
      return brace >= 0 && isTypeBrace(tokens, brace, enclosing);
    }
    return true;
  }
  if (prev.kind === 'punct' && prev.value === '}') {
    // A conditional type whose true branch is an object type literal (`T extends { a: 1 }
    // ? X : { [K in keyof T as K]: T[K] }`).
    const open = matchingOpen(tokens, colon - 1, '{', '}');
    return open >= 0 && isTypeBrace(tokens, open, enclosing);
  }
  if (prev.kind !== 'ident' && !['string', 'number', 'template'].includes(prev.kind)) return false;
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  for (let j = colon - 1; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    if (value === ')') parens++;
    else if (value === ']') brackets++;
    else if (value === '}') braces++;
    else if (value === '(' || value === '[' || value === '{') {
      const depth = value === '(' ? parens : value === '[' ? brackets : braces;
      if (depth > 0) {
        if (value === '(') parens--;
        else if (value === '[') brackets--;
        else braces--;
        continue;
      }
      if (value === '{') return isTypeBrace(tokens, j, enclosing);
      return true;
    }
  }
  return true;
}

/// Whether the `:` at `colon` ends a statement label (`label: { ... }`), after a name at
/// statement position outside a class or type body where `name: T` is a member's annotation.
function labelColon(tokens, colon, enclosing) {
  if (!isLabelColon(tokens, colon)) return false;
  const brace = enclosing[colon] ?? -1;
  if (brace < 0) return true;
  if (classKeyword(tokens, brace) >= 0) return false;
  return !isTypeBrace(tokens, brace, enclosing);
}

/// Whether the `as` at `at` renames a mapped type's key (`{ [K in keyof T as X]: T[K] }`)
/// rather than asserting an expression's type. Requires the `in` inside the same brackets, a
/// property marker after the closing `]` and a type context for the enclosing brace, so
/// `obj[key as K]`, `(a as T)` and `{ [key in source as any]: 1 }` stay counted.
function mappedTypeAs(tokens, at, enclosing) {
  let depth = 0;
  let braces = 0;
  let open = -1;
  for (let j = at - 1; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    // Skip a nested object type literal in the `in` constraint (`[K in keyof { a: 1 } as K]`).
    if (value === '}') braces++;
    else if (value === '{') {
      if (braces === 0) {
        if (depth === 0) return false;
      } else braces--;
    }
    if (braces > 0) continue;
    if (value === ']') depth++;
    else if (value === '[') {
      if (depth === 0) {
        open = j;
        break;
      }
      depth--;
    } else if (depth === 0 && value === ';') {
      return false;
    }
  }
  if (open < 1) return false;
  let owner = open - 1;
  if (tokens[owner]?.value === 'readonly') owner--;
  if (['-', '+'].includes(tokens[owner]?.value)) owner--;
  if (!['{', ';'].includes(tokens[owner]?.value)) return false;
  const brace = tokens[owner].value === '{' ? owner : (enclosing[open] ?? -1);
  if (!isTypeBrace(tokens, brace, enclosing) && !typeArgumentBrace(tokens, brace, enclosing)) {
    return false;
  }
  let groups = 0;
  let hasIn = false;
  for (let j = open + 1; j < at; j++) {
    const token = tokens[j];
    if (token.kind === 'punct') {
      if (token.value === '(' || token.value === '[' || token.value === '{') groups++;
      else if (token.value === ')' || token.value === ']' || token.value === '}') groups--;
    } else if (groups === 0 && token.kind === 'ident' && token.value === 'in') {
      hasIn = true;
      break;
    }
  }
  if (!hasIn) return false;
  let close = -1;
  let brackets = 0;
  for (let j = at + 1; j < tokens.length; j++) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    if (token.value === '[') brackets++;
    else if (token.value === ']') {
      if (brackets === 0) {
        close = j;
        break;
      }
      brackets--;
    }
  }
  if (close < 0) return false;
  const after = tokens[close + 1];
  if (after?.value === ':' || after?.value === '?') return true;
  return ['-', '+'].includes(after?.value) && tokens[close + 2]?.value === '?';
}

/// Whether the `{` at `brace` sits in a generic type-argument list written in an expression
/// (`Array<{ [K in Keys as K]: number }>`, `f<{ ... }>()`, `new Map<string, { ... }>()`,
/// `class D extends Base<{ ... }> {}`), where the brace is a type literal, not an object. A
/// brace nested inside such a type literal climbs to its owner first; an object literal in
/// an expression (`{ [k in src as any]: 1 }`) is not inside an argument list and stays counted.
function typeArgumentBrace(tokens, brace, enclosing, depth = 0) {
  if (brace < 0 || depth > 8) return false;
  const outer = enclosing[brace];
  if (outer >= 0 && typeArgumentBrace(tokens, outer, enclosing, depth + 1)) return true;
  let groups = 0;
  let angles = 0;
  for (let j = brace - 1; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    if (value === ')' || value === ']' || value === '}') groups++;
    else if (value === '(' || value === '[' || value === '{') {
      if (groups === 0) return false;
      groups--;
    } else if (groups > 0) continue;
    else if (value === '>') angles++;
    else if (value === '<') {
      if (angles === 0) return typeAngleClose(tokens, j) > brace;
      angles--;
    } else if (angles > 0) continue;
    else if (value !== ',') return false;
  }
  return false;
}

/// Whether the `*` at `star` belongs to an `import`/`export` statement head, possibly with a
/// default binding (`import widget, * as ...`) and a `type` modifier (`import type * as ...`).
function namespaceStarHead(tokens, star) {
  let j = star - 1;
  if (tokens[j]?.value === ',') {
    j--;
    if (tokens[j]?.kind !== 'ident') return false;
    j--;
    if (tokens[j]?.value === 'type') j--;
  } else if (tokens[j]?.value === 'type') {
    j--;
  }
  if (tokens[j]?.kind !== 'ident') return false;
  if (!['import', 'export'].includes(tokens[j].value)) return false;
  return !isMemberName(tokens, j);
}

function aliasAs(tokens, at, enclosing) {
  // `* as <name>` in an import/export statement is an alias, never an assertion; the binding
  // name itself may be the contextual keyword `as` (`import * as as from "./m"`), and a
  // default import before it (`import widget, * as as from "./m"`) is still on the same head.
  if (tokens[at - 1]?.value === '*') {
    for (let j = at - 2; j >= 0 && j >= at - 5; j--) {
      if (tokens[j].value === 'type') continue;
      if (namespaceStarHead(tokens, j + 1)) return true;
      break;
    }
  }
  if (tokens[at - 1]?.value === 'as' && tokens[at - 2]?.value === '*') {
    if (namespaceStarHead(tokens, at - 2)) return true;
  }
  for (let brace = enclosing[at]; brace >= 0; brace = enclosing[brace]) {
    if (importClause(tokens, brace)) return true;
  }
  return false;
}

/// The token range of the asserted type, starting just after `as`, with balanced generic, tuple,
/// object and function-type brackets.
const TYPE_CONTINUES = new Set([
  '.',
  '|',
  '&',
  'typeof',
  'keyof',
  'readonly',
  '=>',
  ':',
  '?',
  'is',
  'extends',
  '<',
  ',',
  '(',
  '[',
  '{',
  'import',
]);

function typeAfter(tokens, start) {
  const taken = [];
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let angles = 0;
  let pendingExtends = 0;
  let conditionals = 0;
  for (let j = start; j < tokens.length; j++) {
    const token = tokens[j];
    const value = token.value;
    if (value === '${') {
      // A template literal type is one token; its interpolation run is not a type boundary.
      const last = templateTypeEnd(tokens, j);
      if (last < 0) break;
      taken.push(tokens[last]);
      j = last;
      continue;
    }
    const depth = parens + brackets + braces + angles;
    if (depth === 0) {
      // A line break ends the type once it is complete (`y as Foo\n[0]` is `(y as Foo)[0]`);
      // it continues only after an operator needing a type or before a union, intersection,
      // conditional branch or `extends` continuation.
      if (
        token.nl &&
        taken.length > 0 &&
        !TYPE_CONTINUES.has(taken.at(-1)?.value) &&
        !['.', '=>', '|', '&', 'extends'].includes(value) &&
        !(value === '?' && (pendingExtends > 0 || conditionals > 0)) &&
        !(value === ':' && conditionals > 0)
      ) {
        break;
      }
      // `infer U extends X` is a type-parameter constraint, not a conditional's `extends`.
      if (
        value === 'extends' &&
        !(tokens[j - 1]?.kind === 'ident' && tokens[j - 2]?.value === 'infer')
      )
        pendingExtends++;
      // A conditional type keeps its `?` and matching `:` (`T extends U ? A : B`); a `?` after
      // the conditional is complete starts a JavaScript ternary and ends the type.
      if (value === '?' && pendingExtends > 0) {
        pendingExtends--;
        conditionals++;
        taken.push(token);
        continue;
      }
      if (value === ':' && conditionals > 0) {
        conditionals--;
        taken.push(token);
        continue;
      }
      // `as` and `satisfies` end the type only as operators after a finished type; a qualified
      // member name (`Foo.satisfies`) or a type alias named `satisfies` is part of the type.
      if (token.kind === 'ident' && (value === 'as' || value === 'satisfies')) {
        if (taken.length > 0 && !['.', '?.', '#'].includes(tokens[j - 1]?.value)) break;
        taken.push(token);
        continue;
      }
      // `value as string in obj` / `value as object instanceof Object`: a binary operator
      // keyword after a finished type ends the assertion rather than joining the type.
      if (
        token.kind === 'ident' &&
        (value === 'in' || value === 'instanceof') &&
        taken.length > 0 &&
        !['.', '?.', '#'].includes(tokens[j - 1]?.value)
      ) {
        break;
      }
      if (
        token.nl &&
        token.kind === 'ident' &&
        STATEMENT_KEYWORDS.has(value) &&
        !['.', '?.', '#'].includes(tokens[j - 1]?.value) &&
        // `import("./m").T` on a new line is an import type when it starts the type or
        // continues one after an operator that needs a type, not a dynamic import statement.
        !(
          value === 'import' &&
          tokens[j + 1]?.value === '(' &&
          (taken.length === 0 ||
            ['|', '&', 'typeof', 'keyof', 'readonly', '=>', ':', '?', 'is', 'extends'].includes(
              taken.at(-1)?.value,
            ))
        )
      ) {
        break;
      }
      // A qualified type name keeps its dots: `Foo.Bar<Baz>`, `typeof import("m").T`.
      if (value === '.') {
        const before = taken[taken.length - 1];
        if (
          !before ||
          !['ident', ')', ']'].includes(before.kind === 'ident' ? 'ident' : before.value)
        )
          break;
        taken.push(token);
        continue;
      }
      if (token.kind === 'punct' && TYPE_BOUNDARY.has(value)) break;
      if (value === '<') {
        const before = taken[taken.length - 1];
        // A constructor type may carry a type-parameter list: `new <T>(v: T) => T` and
        // `abstract new <T>(v: T) => T`. The reserved `new` is followed by `<...>` then `(`.
        const constructorParams =
          before?.value === 'new' && tokens[typeAngleClose(tokens, j) + 1]?.value === '(';
        const generic =
          !before ||
          (before.kind === 'ident' && !RESERVED.has(before.value)) ||
          [')', ']', '>'].includes(before.value) ||
          constructorParams;
        const typeParams = taken.length === 0 || (taken.length === 1 && before?.value === 'new');
        if (!generic || (!constructorParams && !hasClosingAngle(tokens, j, typeParams))) break;
        angles++;
        taken.push(token);
        continue;
      }
      if (value === '>') break;
      if (value === '-') {
        // A leading `-` starts a negative literal type (`as -1`); after a finished type it is
        // subtraction and ends the assertion (`value as number - 1`).
        const before = taken[taken.length - 1];
        if (before && !['|', '&', '<', '(', '[', '{', ',', ':', '?'].includes(before.value)) break;
        taken.push(token);
        continue;
      }
      if (value === '=>') {
        taken.push(token);
        continue;
      }
    }
    if (token.kind === 'punct') {
      if (value === '(') parens++;
      else if (value === ')') {
        if (parens === 0) break;
        parens--;
      } else if (value === '[') brackets++;
      else if (value === ']') {
        if (brackets === 0) break;
        brackets--;
      } else if (value === '{') braces++;
      else if (value === '}') {
        if (braces === 0) break;
        braces--;
      } else if (value === '<') angles++;
      else if (value === '>') angles--;
    }
    taken.push(token);
  }
  return taken;
}

function hasClosingAngle(tokens, open, typeParams = false) {
  let angles = 0;
  let groups = 0;
  for (let j = open; j < tokens.length; j++) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    if (value === '(' || value === '[' || value === '{' || value === '${') groups++;
    else if (value === ')' || value === ']' || value === '}') {
      if (groups === 0) return false;
      groups--;
    } else if (value === '<') angles++;
    else if (value === '>') {
      angles--;
      if (angles === 0 && groups === 0) return true;
    } else if (
      groups === 0 &&
      angles === 1 &&
      ([';', '&&', '||', '??'].includes(value) || (value === '=' && !typeParams))
    ) {
      return false;
    }
  }
  return false;
}

/// The index of the `>` matching the `<` at `open`, counting angle and bracket groups, or -1.
function typeAngleClose(tokens, open) {
  let angles = 0;
  let groups = 0;
  for (let j = open; j < tokens.length; j++) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    if (value === '(' || value === '[' || value === '{' || value === '${') groups++;
    else if (value === ')' || value === ']' || value === '}') {
      if (groups === 0) return -1;
      groups--;
    } else if (value === '<') angles++;
    else if (value === '>') {
      angles--;
      if (angles === 0 && groups === 0) return j;
    }
  }
  return -1;
}

function openBefore(tokens, close, open, shut) {
  let depth = 0;
  for (let j = close; j >= 0; j--) {
    if (tokens[j].value === shut) depth++;
    else if (
      tokens[j].value === open ||
      (open === '{' && shut === '}' && tokens[j].value === '${')
    ) {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/// A bare name or a reserved word used as a member name (`obj.default`), never a reserved
/// keyword on its own.
function nameAt(tokens, j) {
  const token = tokens[j];
  if (token?.kind !== 'ident') return false;
  if (!RESERVED.has(token.value)) return true;
  return ['.', '?.', '#'].includes(tokens[j - 1]?.value);
}

/// The member chain ending at `at` (e.g. `row.sentAt`), without call arguments or index terms.
/// The receiver expression immediately before a call's `(`: an identifier chain or an index
/// expression, rendered the same way a postfix key renders its own chain.
function receiverBefore(tokens, at) {
  if (tokens[at]?.value === ']') {
    const open = openBefore(tokens, at, '[', ']');
    if (open >= 0) {
      const inner = tokens.slice(open + 1, at);
      const tail =
        inner.length === 1 && ['number', 'string'].includes(inner[0].kind)
          ? `[${inner[0].raw}]`
          : '[...]';
      return `${chainBefore(tokens, open - 1)}${tail}`;
    }
  }
  return chainBefore(tokens, at);
}

function chainBefore(tokens, at) {
  let out = '';
  let j = at;
  while (j >= 0) {
    // `import.meta` and `new.target` are metaproperties whose head is a reserved keyword.
    const metaProperty =
      (tokens[j]?.value === 'import' &&
        tokens[j + 1]?.value === '.' &&
        tokens[j + 2]?.value === 'meta') ||
      (tokens[j]?.value === 'new' &&
        tokens[j + 1]?.value === '.' &&
        tokens[j + 2]?.value === 'target');
    if (!nameAt(tokens, j) && !metaProperty) break;
    let name = tokens[j].raw;
    j--;
    if (tokens[j]?.value === '#') {
      name = `#${name}`;
      j--;
    }
    out = name + out;
    const dot = tokens[j];
    if (dot && (dot.value === '.' || dot.value === '?.')) {
      const head =
        nameAt(tokens, j - 1) ||
        (dot.value === '.' &&
          ((tokens[j - 1]?.value === 'import' && name === 'meta') ||
            (tokens[j - 1]?.value === 'new' && name === 'target')));
      if (head) {
        out = dot.value + out;
        j -= 1;
        continue;
      }
    }
    break;
  }
  return out;
}

/// Whether a `?` at the same bracket depth precedes `at` in its expression, so the `:` after a
/// `!` closes a conditional rather than a definite assignment's type.
function ternaryBefore(tokens, at) {
  return ternaryQuestionBefore(tokens, at) >= 0;
}

/// A short key for the postfix expression before `!`: the member chain and the last group only,
/// so an unrelated edit inside a call's arguments does not change the key.
function postfixKey(tokens, bang) {
  const last = tokens[bang - 1];
  if (!last) return null;
  // `x!!` and `x!!!` are nested non-null assertions; each `!` is its own site.
  if (last.value === '!') {
    const inner = postfixKey(tokens, bang - 1);
    return inner ? `${inner}!` : null;
  }
  if (last.value === '>' && last.jsxEnd) return '<jsx>!';
  if (last.value === '>') {
    if (!closesInstantiation(tokens, bang - 1)) return null;
    let depth = 0;
    for (let j = bang - 1; j >= 0; j--) {
      if (tokens[j].value === '>') depth++;
      else if (tokens[j].value === '<') {
        depth--;
        if (depth === 0) return `${chainBefore(tokens, j - 1)}<...>!`;
      }
    }
    return null;
  }
  if (last.value === '}') {
    const open = openBefore(tokens, bang - 1, '{', '}');
    if (open < 0) return null;
    if (classKeyword(tokens, open) >= 0) return 'class{...}!';
    if (functionBodyBefore(tokens, open) >= 0) return 'function{...}!';
    if (tokens[open - 1]?.value === ')' && functionKeyword(tokens, open - 1) >= 0) {
      return 'function{...}!';
    }
    return '{...}!';
  }
  if (last.value === ')' || last.value === ']') {
    const [open, shut] = last.value === ')' ? ['(', ')'] : ['[', ']'];
    const at = openBefore(tokens, bang - 1, open, shut);
    if (at < 0) return null;
    // A generic call `obj.m<T>(x)!` keeps its callee before the type arguments, matching the
    // instantiation expression key `obj.m<...>!`; an optional generic call `fn?.<T>(x)!` keeps
    // its receiver and the `?.`, like `fn?.()!`.
    const lt =
      shut === ')' && tokens[at - 1]?.value === '>' ? matchingOpen(tokens, at - 1, '<', '>') : -1;
    if (lt >= 0 && tokens[lt - 1]?.value === '?.') {
      return `${receiverBefore(tokens, lt - 2)}?.<...>(...)!`;
    }
    if (lt >= 0 && closesInstantiation(tokens, at - 1)) {
      return `${chainBefore(tokens, lt - 1)}<...>(...)!`;
    }
    let tail;
    // An optional call `fn?.()!` or optional index `a?.[0]!` keeps its receiver: the `?.`
    // already precedes the `(` or `[`.
    const optional = tokens[at - 1]?.value === '?.';
    if (shut === ')') tail = '(...)';
    else {
      const inner = tokens.slice(at + 1, bang - 1);
      tail =
        inner.length === 1 && ['number', 'string'].includes(inner[0].kind)
          ? `[${inner[0].raw}]`
          : '[...]';
    }
    const receiver = optional ? `${receiverBefore(tokens, at - 2)}?.` : chainBefore(tokens, at - 1);
    return `${receiver}${tail}!`;
  }
  if (nameAt(tokens, bang - 1)) return `${chainBefore(tokens, bang - 1)}!`;
  if (isLiteral(last)) return `${last.raw}!`;
  return null;
}

function render(tokens) {
  let out = '';
  let previous = '';
  let groups = 0;
  for (const token of tokens) {
    const value = token.raw;
    // A `:` at top level separates the branches of a conditional type (`T extends U ? A : B`),
    // not an object member's key, which sits inside a group.
    const conditionalColon = value === ':' && groups === 0;
    const tightBefore =
      !conditionalColon &&
      [',', ';', ')', ']', '}', '.', '?.', '!', '[', '<', '>', ':'].includes(value);
    const tightAfter = ['(', '[', '{', '.', '?.', '!', '<', '>', '-', '+'].includes(previous);
    const arrowBefore = value === '<' && previous === '=>';
    const importCall = value === '(' && previous === 'import';
    if (out && !importCall && (arrowBefore || (!tightBefore && !tightAfter))) out += ' ';
    out += value;
    previous = value;
    if (['(', '[', '{', '<'].includes(value)) groups++;
    else if ([')', ']', '}', '>'].includes(value) && groups > 0) groups--;
  }
  return out;
}

const EXPRESSION_START = new Set(['(', '[', '{', '<', '!', '-', '+', '~', '++', '--', '${']);

function startsExpression(token) {
  if (!token) return false;
  if (isLiteral(token) || token.kind === 'ident') return true;
  return token.kind === 'punct' && EXPRESSION_START.has(token.value);
}

function closeAfter(tokens, open, opening, closing) {
  let depth = 0;
  for (let j = open; j < tokens.length; j++) {
    if (
      tokens[j].value === opening ||
      (opening === '{' && closing === '}' && tokens[j].value === '${')
    ) {
      depth++;
    } else if (tokens[j].value === closing) {
      depth--;
      if (depth === 0) return j;
    }
  }
  return -1;
}

/// Keywords that take a generic type-parameter list before a body or signature, never an
/// angle-bracket assertion.
const GENERIC_DECLARATION = new Set(
  'class function interface type enum namespace module declare abstract'.split(' '),
);

/// Whether the token at `at` is the end of a semicolonless `type <name> = <type>` declaration:
/// scanning back over the alias's type reaches the `=` of a `type` alias head before any
/// statement boundary.
function typeAliasEndsAt(tokens, at) {
  let depth = 0;
  let angles = 0;
  for (let j = at; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind !== 'punct') continue;
    const value = token.value;
    if (value === ')' || value === ']' || value === '}') depth++;
    else if (value === '(' || value === '[' || value === '{' || value === '${') {
      if (depth === 0) return false;
      depth--;
    } else if (value === '>') angles++;
    else if (value === '<') {
      if (angles === 0) return false;
      angles--;
    } else if (depth === 0 && angles === 0) {
      if (value === '=') return typeAliasHead(tokens, j);
      if (value === ';') return false;
    }
  }
  return false;
}

/// Whether the `let`/`const`/`var` at `name` starts a variable declaration statement rather than
/// a `for` header, member or nested declarator.
function declarationKeywordAt(tokens, name) {
  if (!['let', 'const', 'var'].includes(tokens[name]?.value)) return false;
  if (isMemberName(tokens, name)) return false;
  let j = name - 1;
  while (
    tokens[j]?.kind === 'ident' &&
    ['export', 'declare', 'default'].includes(tokens[j].value) &&
    !isMemberName(tokens, j)
  )
    j--;
  if (j < 0) return true;
  const before = tokens[j];
  if (before.kind === 'ident') return ['else', 'do'].includes(before.value);
  if (before.kind !== 'punct') return false;
  if (before.value === ';' || before.value === '{') return true;
  if (before.value === '}') return isBlockBrace(tokens, j);
  return Boolean(tokens[name].nl) && endsExpression(tokens, j);
}

/// Whether the token at `at` ends a semicolonless declaration statement — an `export` brace
/// list, an import/export module string, or a variable declaration whose current declarator has
/// no initializer — after which a `<` on the next line starts a new statement.
function declarationEndsAt(tokens, at) {
  const token = tokens[at];
  if (token?.kind === 'string' && ['from', 'import'].includes(tokens[at - 1]?.value)) return true;
  if (token?.value === '}') {
    const open = openBefore(tokens, at, '{', '}');
    if (open >= 0) {
      let head = open - 1;
      if (tokens[head]?.value === 'type') head--;
      if (tokens[head]?.value === 'export') return true;
    }
  }
  let depth = 0;
  let angles = 0;
  let head = -1;
  for (let j = at; j >= 0; j--) {
    const t = tokens[j];
    if (t.kind === 'punct') {
      const value = t.value;
      if (value === ')' || value === ']' || value === '}') depth++;
      else if (value === '(' || value === '[' || value === '{' || value === '${') {
        if (depth === 0) break;
        depth--;
      } else if (value === '>') angles++;
      else if (value === '<') {
        if (angles === 0) return false;
        angles--;
      } else if (depth === 0 && angles === 0 && [';', '{', '}'].includes(value)) break;
    } else if (depth === 0 && angles === 0 && declarationKeywordAt(tokens, j)) {
      head = j;
      break;
    }
  }
  if (head < 0) return false;
  // An initializer on the declarator holding `at` lets the declaration continue across the
  // newline as a comparison; a declarator without one ends at the line break.
  let start = head + 1;
  depth = 0;
  angles = 0;
  for (let j = head + 1; j <= at; j++) {
    const t = tokens[j];
    if (t.kind !== 'punct') continue;
    const value = t.value;
    if (value === '(' || value === '[' || value === '{' || value === '${') depth++;
    else if (value === ')' || value === ']' || value === '}') {
      if (depth > 0) depth--;
    } else if (value === '<') angles++;
    else if (value === '>') {
      if (angles > 0) angles--;
    } else if (depth === 0 && angles === 0 && value === ',') start = j + 1;
  }
  depth = 0;
  angles = 0;
  for (let j = start; j <= at; j++) {
    const t = tokens[j];
    if (t.kind !== 'punct') continue;
    const value = t.value;
    if (value === '(' || value === '[' || value === '{' || value === '${') depth++;
    else if (value === ')' || value === ']' || value === '}') {
      if (depth > 0) depth--;
    } else if (value === '<') angles++;
    else if (value === '>') {
      if (angles > 0) angles--;
    } else if (depth === 0 && angles === 0 && value === '=') return false;
  }
  return true;
}

/// Whether an ambient function declaration (`declare function f(): string`) without a body ends
/// at `at`: scanning back over its return type reaches a `function` keyword with a `declare`
/// modifier, so the statement ends inside its type rather than at a `}` body.
function ambientFunctionEndsAt(tokens, at) {
  let depth = 0;
  let angles = 0;
  for (let j = at; j >= 0; j--) {
    const t = tokens[j];
    if (t.kind === 'punct') {
      const value = t.value;
      if (value === ')' || value === ']' || value === '}') depth++;
      else if (value === '(' || value === '[' || value === '{' || value === '${') {
        if (depth === 0) return false;
        depth--;
      } else if (value === '>') angles++;
      else if (value === '<') {
        if (angles === 0) return false;
        angles--;
      } else if (depth === 0 && angles === 0 && [';', '{', '}'].includes(value)) return false;
    } else if (
      depth === 0 &&
      angles === 0 &&
      t.kind === 'ident' &&
      t.value === 'function' &&
      !isMemberName(tokens, j)
    ) {
      let hasDeclare = false;
      for (let k = j - 1; k >= 0; k--) {
        const m = tokens[k];
        if (m.kind !== 'ident' || isMemberName(tokens, k)) break;
        if (m.value === 'declare') hasDeclare = true;
        if (!['declare', 'export', 'default', 'async'].includes(m.value)) break;
      }
      return hasDeclare;
    }
  }
  return false;
}

/// Whether the token at `at` ends a semicolonless statement, so a following `/` or `<` on a
/// new line starts a new statement rather than continuing the declaration or jump.
function statementEndsAt(tokens, at) {
  return (
    typeAliasEndsAt(tokens, at) ||
    declarationEndsAt(tokens, at) ||
    ambientFunctionEndsAt(tokens, at) ||
    jumpStatementEndsAt(tokens, at)
  );
}

/// Whether the token at `at` ends a `break label`, `continue label` or `debugger` statement,
/// whose optional label must sit on the same line; a following `/` starts a regex and `<` an
/// angle assertion at the new line.
function jumpStatementEndsAt(tokens, at) {
  const token = tokens[at];
  if (token?.kind !== 'ident' || isMemberName(tokens, at)) return false;
  if (token.value === 'debugger') return true;
  if (token.value === 'break' || token.value === 'continue') {
    const label = tokens[at + 1];
    return !label || label.nl;
  }
  const before = tokens[at - 1];
  return (
    !token.nl &&
    Boolean(before) &&
    (before.value === 'break' || before.value === 'continue') &&
    !isMemberName(tokens, at - 1)
  );
}

/// Whether a `>` at the end of `tokens` followed by `=` closes type parameters or type
/// arguments in a type position, so the lexer must split the `>=` operator.
function typeAngleBeforeEquals(tokens) {
  let angles = 0;
  let lt = -1;
  for (let j = tokens.length - 1; j >= 0; j--) {
    const token = tokens[j];
    const value = token.value;
    if (token.kind === 'punct') {
      if ([')', ']', '}'].includes(value)) {
        j = openBefore(tokens, j, { ')': '(', ']': '[', '}': '{' }[value], value);
        if (j < 0) return false;
        continue;
      }
      if (value === '>') {
        angles++;
        continue;
      }
      if (value === '<') {
        if (angles > 0) angles--;
        else {
          lt = j;
          break;
        }
        continue;
      }
      if (angles > 0 || [',', '.', '=', '|', '&', '?', ':'].includes(value)) continue;
      return false;
    }
    if (angles > 0) continue;
    if (token.kind === 'ident' && EXPRESSION_ONLY.has(value)) return false;
  }
  if (lt < 0 || angles > 0) return false;
  const close = typeAngleClose(tokens, lt);
  if (close >= 0 && close !== tokens.length) return false;
  if (typeParameterHead(tokens, lt)) return true;
  const enclosing = new Array(tokens.length);
  const stack = [];
  for (let j = 0; j < tokens.length; j++) {
    if (tokens[j].value === '}') stack.pop();
    enclosing[j] = stack.at(-1) ?? -1;
    if (tokens[j].value === '{' || tokens[j].value === '${') stack.push(j);
  }
  return inTypePosition(tokens, lt, enclosing);
}

/// Whether the `<` at `lt` opens a declaration's type-parameter list (`type M<T>`,
/// `function f<T>`, `class C<T>`, `interface I<T>`, with modifiers).
function typeParameterHead(tokens, lt) {
  if (tokens[lt - 1]?.kind !== 'ident') return false;
  let k = lt - 2;
  while (
    tokens[k]?.kind === 'ident' &&
    ['declare', 'export', 'default', 'abstract', 'async'].includes(tokens[k].value)
  ) {
    k--;
  }
  return (
    tokens[k]?.kind === 'ident' &&
    ['type', 'interface', 'class', 'function'].includes(tokens[k].value) &&
    !isMemberName(tokens, k)
  );
}

/// Whether the `>` at `gt` closes type arguments whose `<` sits in a type position (`x as
/// Array<string>`, a parameter annotation or a heritage clause) rather than an expression.
function typeAngleInTypePosition(tokens, gt, enclosing) {
  const lt = matchingOpen(tokens, gt, '<', '>');
  if (lt < 0) return false;
  return inTypePosition(tokens, lt, enclosing);
}

/// An angle-bracket assertion `<T>expr` in a `.ts` file, where `<` is at an expression start.
/// Returns `{ key, line }`-ready key parts and the index of its closing `>`, or null for a
/// comparison, a generic arrow, a declaration's type parameters or a signature.
function angleAssertion(tokens, open, enclosing) {
  const before = tokens[open - 1];
  // A semicolonless `type` alias declaration ends at the newline, so a `<` on the next line
  // starts an assertion there rather than continuing the alias's type.
  const newLine = Boolean(tokens[open].nl);
  // A semicolonless declaration ends at the newline, so a `<` on the next line starts an
  // assertion rather than continuing the declaration.
  const afterDeclaration = newLine && statementEndsAt(tokens, open - 1);
  // A control-statement `)` or a block `}` ends a statement, so an angle assertion starts there.
  if (!afterDeclaration && endsExpressionToken(tokens, open - 1)) {
    // `a < b > <any>value` and `f<T> <string>x`: the `>` before the assertion can be a
    // relational comparison (TS parses the `<...>` after it as an angle assertion), while a
    // `>` closing a type in an `as` type or annotation keeps its expression ended.
    const closesComparison =
      before?.value === '>' &&
      !before.jsxEnd &&
      !typeAngleInTypePosition(tokens, open - 1, enclosing);
    if (!closesComparison) return null;
  }
  // A second `<` is a shift or comparison and `.<T>` an optional call with type arguments,
  // not the start of an assertion — unless the earlier `<` is a binary comparison operator
  // (`left < <string>value`), which ends an expression and so lets this `<` open one.
  const comparison = before?.value === '<' && endsExpressionToken(tokens, open - 2);
  if ((before?.value === '<' && !comparison) || before?.value === '?.' || before?.value === '.')
    return null;
  if (before?.kind === 'ident' && GENERIC_DECLARATION.has(before.value)) return null;
  // `function* <T>(...) {}` and generator methods `*<T>(...) {}`: the `*` belongs to the
  // generator head, not to a multiplication of an expression before it.
  if (
    before?.value === '*' &&
    tokens[open - 2]?.value !== 'yield' &&
    !endsExpressionToken(tokens, open - 2)
  )
    return null;
  // An optional generic method signature (`foo?<T>(): void`) in a class, interface or type
  // literal body is a declaration, not an assertion.
  if (before?.value === '?' && optionalMethodHead(tokens, open, enclosing)) return null;
  // A generic call signature (`interface I { <T>(): T }`) starts with `<T>` at a member
  // position in a type literal body, not an assertion.
  if (genericCallSignature(tokens, open, enclosing)) return null;
  // `class C { delete<T>() {} }`: a reserved word used as a method name, where `<T>` is the
  // generic parameter list and `(...)` the parameters of a body or signature, not an assertion.
  if (before?.kind === 'ident' && RESERVED.has(before.value)) {
    const close = hasClosingAngle(tokens, open) ? typeAngleClose(tokens, open) : -1;
    const after = close >= 0 ? tokens[close + 1] : null;
    if (after?.value === '(') {
      const shut = closeAfter(tokens, close + 1, '(', ')');
      const next = shut >= 0 ? tokens[shut + 1] : null;
      if (
        next?.value === '{' ||
        (next?.value === ':' && !ternaryBefore(tokens, shut + 1) && !isCaseColon(tokens, shut + 1))
      )
        return null;
    }
  }
  let angles = 0;
  let groups = 0;
  let close = -1;
  for (let j = open + 1; j < tokens.length; j++) {
    const token = tokens[j];
    const value = token.value;
    if (token.kind === 'punct') {
      if (value === '(' || value === '[' || value === '{' || value === '${') groups++;
      else if (value === ')' || value === ']' || value === '}') {
        if (groups === 0) return null;
        groups--;
      } else if (value === '<') angles++;
      else if (value === '<<') {
        // `Array<<T>(x: T) => T>`: a nested generic directly after a generic opener is two
        // `<` openers inside a type, not a shift operator.
        angles += 2;
      } else if (value === '>') {
        if (angles === 0 && groups === 0) {
          close = j;
          break;
        }
        angles--;
      } else if (
        groups === 0 &&
        angles === 0 &&
        [';', '=', '&&', '||', '??', '++', '--'].includes(value)
      ) {
        return null;
      }
    } else if (!['ident', 'string', 'number', 'template'].includes(token.kind)) return null;
  }
  if (close < 0) return null;
  const inner = expandAngleShifts(typeTokens(tokens, open + 1, close));
  if (inner.length === 0) return null;
  // A leading union or intersection operator (`<| string>value`, `<& { a: string }>value`)
  // belongs to the type, as in `value as | string`.
  let lead = 0;
  if (inner[0].value === '|' || inner[0].value === '&') lead = 1;
  const first = inner[lead];
  const numeric =
    first?.kind === 'number' ||
    (['-', '+'].includes(first?.value) && inner[lead + 1]?.kind === 'number');
  if (
    !first ||
    (!numeric &&
      !(
        first.kind === 'ident' ||
        first.kind === 'string' ||
        first.kind === 'template' ||
        // `< <T>(t: T) => T>id` is a generic function type; the loop above balanced its `<`.
        ['(', '[', '{', '<'].includes(first.value)
      ))
  ) {
    return null;
  }
  if (!angleAssertionEnds(tokens, close)) return null;
  return { close, key: `as ${render(inner)}` };
}

/// Keywords that can precede a member name in a class, interface or type literal body.
const MEMBER_MODIFIER = new Set(
  'readonly public private protected static abstract declare override'.split(' '),
);

/// Whether the token at `at` is at the top level of the brace at `brace`: no unmatched call
/// parentheses, brackets, braces or template interpolation opens between them.
function atBraceTop(tokens, brace, at) {
  let depth = 0;
  for (let j = brace + 1; j < at; j++) {
    if (tokens[j].kind !== 'punct') continue;
    const value = tokens[j].value;
    if (value === '(' || value === '[' || value === '{' || value === '${') depth++;
    else if (value === ')' || value === ']' || value === '}') {
      if (depth === 0) return false;
      depth--;
    }
  }
  return depth === 0;
}

/// Whether `<T>` at `open` starts a generic call signature (`interface I { <T>(): T }`) in a
/// type literal body: at a member boundary and followed by a parameter list and return type.
function genericCallSignature(tokens, open, enclosing) {
  const before = tokens[open - 1];
  if (!before) return false;
  const brace = enclosing[open];
  if (brace < 0 || !isTypeBrace(tokens, brace, enclosing)) return false;
  if (!atBraceTop(tokens, brace, open)) return false;
  const separator =
    ['{', ';', ',', '}'].includes(before.value) ||
    (before.kind === 'ident' && MEMBER_MODIFIER.has(before.value));
  if (!separator && !endsMember(tokens, open, brace, enclosing)) return false;
  const close = typeAngleClose(tokens, open);
  if (close < 0 || tokens[close + 1]?.value !== '(') return false;
  const shut = closeAfter(tokens, close + 1, '(', ')');
  const after = shut >= 0 ? tokens[shut + 1] : null;
  return Boolean(after) && [':', ';', '}', ','].includes(after.value);
}

/// Whether the `?`-prefixed generic at `open` is an optional method signature (`foo?<T>(): T`)
/// inside a class, interface or type literal body, where the preceding name starts a member.
function optionalMethodHead(tokens, open, enclosing) {
  const end = open - 2;
  let name = end;
  if (tokens[end]?.value === ']') {
    name = openBefore(tokens, end, '[', ']');
    if (name < 0) return false;
  } else if (!['ident', 'string', 'number'].includes(tokens[end]?.kind)) {
    return false;
  }
  const brace = enclosing?.[open] ?? -1;
  if (brace < 0 || enclosing[name] !== brace) return false;
  if (!atBraceTop(tokens, brace, open)) return false;
  const start = tokens[name - 1];
  if (!start) return false;
  const separator = ['{', ';', '}', ','].includes(start.value) || MEMBER_MODIFIER.has(start.value);
  // A member on a new line without a separator (`a: string\nfoo?<U>()`) starts after a token
  // that ends a type; after an expression-continuing token (`=`, `(`, operators) `name ?` is a
  // conditional expression, not a member head.
  if (!separator && !endsMember(tokens, name, brace, enclosing)) return false;
  const close = typeAngleClose(tokens, open);
  if (close < 0 || tokens[close + 1]?.value !== '(') return false;
  const shut = closeAfter(tokens, close + 1, '(', ')');
  const after = shut >= 0 ? tokens[shut + 1] : null;
  if (!after || !['{', ':', ';'].includes(after.value)) return false;
  return (
    classKeyword(tokens, brace) >= 0 ||
    isTypeBrace(tokens, brace, enclosing) ||
    typeArgumentBrace(tokens, brace, enclosing)
  );
}

/// Whether `tokens[close]` is the closing `>` of an angle-bracket assertion: the token after
/// it starts an expression, and a call there is not an arrow function or a typed signature.
function angleAssertionEnds(tokens, close) {
  const next = tokens[close + 1];
  if (!startsExpression(next)) return false;
  if (next.value === '(') {
    const shut = closeAfter(tokens, close + 1, '(', ')');
    const after = shut >= 0 ? tokens[shut + 1] : null;
    if (after?.value === '=>') return false;
    // A return type annotation (`<T>(x): T => x`) follows the parameter list; a `:` that
    // belongs to an enclosing ternary (`cond ? <Foo>(value) : () => 1`) or ends a `case`/
    // `default` clause (`case <Foo>(value): () => 1`) does not, even when the following
    // statement is an arrow function.
    if (
      after?.value === ':' &&
      !ternaryBefore(tokens, shut + 1) &&
      !isCaseColon(tokens, shut + 1) &&
      arrowAfterColon(tokens, shut + 1)
    ) {
      return false;
    }
  }
  return true;
}

/// Whether a top-level `=>` follows the `:` at `colon`, making it a return type annotation
/// rather than a ternary's alternative separator.
function arrowAfterColon(tokens, colon) {
  let depth = 0;
  let angles = 0;
  let questions = 0;
  for (let j = colon + 1; j < tokens.length; j++) {
    const token = tokens[j];
    if (token.kind === 'punct') {
      const value = token.value;
      if (value === '(' || value === '[' || value === '{') depth++;
      else if (value === ')' || value === ']' || value === '}') {
        if (depth === 0) return false;
        depth--;
      } else if (value === '<') angles++;
      else if (value === '>') {
        if (angles === 0) return false;
        angles--;
      } else if (depth === 0 && angles === 0) {
        if (value === '=>') {
          if (questions === 0) return true;
          continue;
        }
        if (value === '?') questions++;
        else if (value === ':') {
          if (questions === 0) return false;
          questions--;
        } else if ([';', ',', '=', '&&', '||', '??'].includes(value)) return false;
      }
    }
  }
  return false;
}

/// The tokens between `start` and `end` with each template literal type's interpolation run
/// collapsed onto its final `template` token, so rendering the type gives `` `a${string}b` ``.
/// Split a `<<` token inside an angle type into its two `<` openers, so `Array<<T>(x: T) => T>`
/// renders and classifies as nested generics rather than a shift.
function expandAngleShifts(tokens) {
  const out = [];
  for (const token of tokens) {
    if (token.value === '<<') {
      out.push({ ...token, raw: '<', value: '<' });
      out.push({ ...token, raw: '<', value: '<', nl: false });
    } else out.push(token);
  }
  return out;
}

function typeTokens(tokens, start, end) {
  const out = [];
  for (let j = start; j < end; j++) {
    if (tokens[j].value === '${') {
      const last = templateTypeEnd(tokens, j);
      if (last >= 0 && last < end) {
        out.push(tokens[last]);
        j = last;
        continue;
      }
    }
    out.push(tokens[j]);
  }
  return out;
}

/// The index of the final `template` token of a template literal type whose first `${` is at
/// `start`, or -1. The tokenizer emits each `${...}` interpolation's inner tokens before the
/// template token, so a type position consumes the whole run.
function templateTypeEnd(tokens, start) {
  let level = 0;
  for (let j = start; j < tokens.length; j++) {
    const token = tokens[j];
    if (token.kind === 'template') {
      // A nested template literal inside an interpolation is skipped; only the outer template
      // token closes the type.
      if (level === 0) return j;
      continue;
    }
    if (token.kind !== 'punct') continue;
    if (token.value === '${' || token.value === '{') level++;
    else if (token.value === '}') {
      level--;
      if (level < 0) return -1;
    }
  }
  return -1;
}

/// Keywords that start a declarator whose `!` is a definite assignment assertion.
const DECLARATOR_KEYWORDS = new Set(['let', 'const', 'var']);

/// Statement keywords that place an expression containing `x!` rather than a declaration name.
const EXPRESSION_KEYWORDS = new Set(
  'case return throw if while for switch with else do yield await new typeof void delete in of instanceof export default type interface enum namespace module declare abstract function class import'.split(
    ' ',
  ),
);

/// Whether the `void` at `at` ends a type rather than starting a `void` expression.
function isTypeVoid(tokens, at) {
  return [':', '=>', '|', '&', '<', '['].includes(tokens[at - 1]?.value);
}

/// Whether the `!` at `bang` is a definite assignment assertion in a declaration (`let x!: T`,
/// `(x!: T)`, a class property `a!: T`), not a non-null assertion before a colon in a `switch`
/// case clause. Requires the name before `!` to start inside a declaration list, parameter list
/// or class/interface body.
function definiteAssignment(tokens, bang) {
  if (bang < 1 || !nameAt(tokens, bang - 1)) return false;
  let parens = 0;
  let brackets = 0;
  let braces = 0;
  let declarators = 0;
  for (let j = bang - 2; j >= 0; j--) {
    const token = tokens[j];
    if (token.kind === 'punct') {
      const value = token.value;
      if (value === ',' && parens + brackets + braces === 0) declarators++;
      if (value === ')' || value === ']' || value === '}') {
        if (value === ')') parens++;
        else if (value === ']') brackets++;
        else braces++;
        continue;
      }
      if (value === '(' || value === '[' || value === '{') {
        const depth = value === '(' ? parens : value === '[' ? brackets : braces;
        if (depth > 0) {
          if (value === '(') parens--;
          else if (value === '[') brackets--;
          else braces--;
          continue;
        }
        // An unmatched opener: a parameter list or a class/interface/object-type body.
        return value === '(' || value === '{';
      }
      if (parens + brackets + braces > 0) continue;
      if (value === ';') return true;
      if (value === '}') return true;
      continue;
    }
    if (parens + brackets + braces > 0 || token.kind !== 'ident') continue;
    if (DECLARATOR_KEYWORDS.has(token.value)) return true;
    // `let a: () => void, b!: number` and `let a = void 0, b!: number`: a `void` in an earlier
    // declarator continues to the declaration keyword; a bare `void` after a newline stops.
    if (token.value === 'void' && (isTypeVoid(tokens, j) || declarators > 0)) continue;
    if (EXPRESSION_KEYWORDS.has(token.value)) return false;
  }
  return false;
}

/// Whether the `!` at `bang` is an untyped class field's definite assignment marker
/// (`field!;`, `field! = value;`) at the top level of a class body, not a postfix non-null
/// assertion on an expression. `this.field!` and `x = y!` are expressions, not declarations.
function classFieldBang(tokens, bang, enclosing, next) {
  if (![':', ';', '=', '}'].includes(next?.value) && next !== undefined) return false;
  const brace = enclosing[bang];
  if (brace < 0 || classKeyword(tokens, brace) < 0) return false;
  const name = bang - 1;
  if (nameAt(tokens, name) && !['.', '?.', '#', '!'].includes(tokens[name - 1]?.value)) {
    return memberStart(tokens, name, brace, enclosing);
  }
  // A computed (`[k]!`), string (`"s"!`) or numeric (`1!`) field name is still a declaration.
  if (tokens[name]?.value === ']') {
    const open = openBefore(tokens, name, '[', ']');
    if (open > 0) return computedFieldStart(tokens, open, bang);
  }
  if (['string', 'number'].includes(tokens[name]?.kind))
    return memberStart(tokens, name, brace, enclosing);
  return false;
}

/// Whether the class member name or name opener at `at` begins a member rather than continuing
/// an expression (`x = arr[0]!` is a non-null assertion).
function memberStart(tokens, at, brace, enclosing) {
  const before = tokens[at - 1];
  if (!before) return false;
  if (['{', ';', '}'].includes(before.value)) return true;
  if (before.kind === 'ident' && MEMBER_MODIFIERS.has(before.value)) return true;
  return endsMember(tokens, at, brace, enclosing);
}

/// Whether the member at `at` starts a new line after a finished member. A member's type can
/// end in `void` (`a(): void`) or another reserved word, which does not end an expression but
/// does end a member inside a class or type body.
function endsMember(tokens, at, brace, enclosing) {
  if (!tokens[at]?.nl) return false;
  if (endsExpressionToken(tokens, at - 1)) return true;
  // A member's return type ends `: void`; a unary `void` expression (`x = void\n foo!`) does
  // not end a member.
  if (tokens[at - 1]?.value !== 'void' || tokens[at - 2]?.value !== ':') return false;
  if (brace < 0) return false;
  return (
    classKeyword(tokens, brace) >= 0 ||
    isTypeBrace(tokens, brace, enclosing) ||
    typeArgumentBrace(tokens, brace, enclosing)
  );
}

/// Whether a computed class field name starting at `open` takes the definite-assignment `!` at
/// `bang` (`[k]!: string`, `readonly [k]!: string`, `@dec [k]!: string`) rather than being an
/// indexed non-null assertion continuing an initializer (`x = arr\n[0]!;`, `x = get[0]!;`,
/// `x = { 0: "a" }[0]!;`). At a member boundary the brackets always open a member; elsewhere
/// only a typed field (`!: ...`, not a conditional's `:`) is a declaration.
function computedFieldStart(tokens, open, bang) {
  const before = tokens[open - 1];
  if (!before) return false;
  if (before.kind === 'punct') {
    if (before.value === '{' || before.value === ';') return true;
    if (before.value === '}' && isBlockBrace(tokens, open - 1)) return true;
  }
  return tokens[bang + 1]?.value === ':' && !ternaryBefore(tokens, bang);
}

/// Keywords that may precede a declaration named `as` (`type as<T> = T`, `namespace as {}`).
const DECLARATION_KEYWORDS = new Set(
  'type interface class namespace module enum function const let var'.split(' '),
);
/// Whether the `as` at `at` names a declaration (`type as<T> = T`, `namespace as {}`) rather
/// than asserting an expression: after a declaration keyword at statement position, followed by
/// a declaration head (`<`, `(`, `{`) or bounds.
function declarationNamedAs(tokens, at) {
  const keyword = tokens[at - 1];
  if (keyword?.kind !== 'ident' || !DECLARATION_KEYWORDS.has(keyword.value)) return false;
  const beforeKeyword = tokens[at - 2];
  if (beforeKeyword) {
    if (beforeKeyword.kind === 'punct') {
      // Only a block boundary starts a declaration: a JSX expression container `{type as (Foo)}`
      // and an object literal are expressions, not statement positions.
      if (beforeKeyword.value === ';') {
        // a statement boundary
      } else if (beforeKeyword.value === '}') {
        if (!isBlockBrace(tokens, at - 2)) return false;
      } else if (beforeKeyword.value === '{') {
        if (beforeKeyword.jsxExpression) return false;
        const close = closeAfter(tokens, at - 2, '{', '}');
        if (close < 0 || !isBlockBrace(tokens, close)) return false;
      } else return false;
    } else if (
      beforeKeyword.kind === 'ident' &&
      !['export', 'declare', 'abstract'].includes(beforeKeyword.value)
    ) {
      return false;
    } else if (beforeKeyword.kind !== 'ident') return false;
  }
  const next = tokens[at + 1];
  return Boolean(next) && ['<', '(', '{', 'extends', 'implements'].includes(next.value);
}

/// Modifiers that may precede a member named `as` (`class C { static as() {} }`, `get as() {}`).
const MEMBER_MODIFIERS = new Set(
  'static get set async public private protected readonly abstract override declare accessor'.split(
    ' ',
  ),
);

/// Whether the `as` at `at` is a class or object method named `as` after modifiers
/// (`static as() {}`, `get as() {}`), not an assertion.
function memberNamedAs(tokens, at, enclosing) {
  const next = tokens[at + 1];
  if (next?.value !== '(' && next?.value !== '<') return false;
  let j = at - 1;
  while (j >= 0 && tokens[j].kind === 'ident' && MEMBER_MODIFIERS.has(tokens[j].value)) j--;
  // A decorator before a member name (`@dec as(): void {}`) belongs to the member, not to an
  // expression ending before it.
  for (;;) {
    const before = decoratorBefore(tokens, j);
    if (before < 0) break;
    j = before;
  }
  const modified = j !== at - 1;
  const start = j + 1;
  const beforeAt = start - 1;
  const braces = ['{', ';', '}'].includes(tokens[beforeAt]?.value);
  // A modifier-shaped identifier is only a member name when the tokens after `as` make a
  // method: `get as (Foo)` in a statement is an assertion on a variable named `get`.
  if (modified && (braces || tokens[beforeAt]?.value === ',')) {
    // Inside a statement block `get as (string)` is an assertion on a variable named `get`;
    // only a class, interface or object-literal body holds methods, and top level holds no
    // member at all even when a standalone block follows `get as (unknown)`.
    const owner = enclosing[at];
    if (owner < 0) return false;
    const classBody = classKeyword(tokens, owner) >= 0;
    const typeBody = !classBody && isTypeBrace(tokens, owner, enclosing);
    const close = closeAfter(tokens, owner, '{', '}');
    if (!classBody && !typeBody && close >= 0 && isBlockBrace(tokens, close)) return false;
    // In a type body a setter signature ends at `;`, `}` or `,` (or a line break), with no
    // body or return type after the parameter list; an ambient class or an abstract method
    // holds the same signature shape.
    const memberAbstract = tokens.slice(start, at).some((token) => token.value === 'abstract');
    if (typeBody || (classBody && (memberAbstract || ambientClass(tokens, owner, enclosing)))) {
      const after = afterParamList(tokens, at);
      if (!after || after.nl || [';', '}', ','].includes(after.value)) return true;
    }
    return methodShapeAfterAs(tokens, at);
  }
  // Without a modifier, `as` is a member name only at the top level of a class body, and only
  // for a method: after the parameter list comes a body `{` or a return type `:`, never the end
  // of an expression like `value = x as (Foo)`. A field before it ends with `{`, `;`, `}` or a
  // line break after an expression (ASI after a semicolonless field).
  const brace = enclosing[at];
  if (brace < 0) return false;
  const classBody = classKeyword(tokens, brace) >= 0;
  const typeBody = !classBody && isTypeBrace(tokens, brace, enclosing);
  if (!classBody && !typeBody) return false;
  if (!braces && !endsMember(tokens, start, brace, enclosing)) return false;
  // In a type body `as(...)` is always a method signature; in a class body it must be a method
  // rather than an assertion type in a field initializer.
  return typeBody || methodShapeAfterAs(tokens, at);
}

/// The index before a decorator expression ending at `j` (`@dec`, `@dec()`, `@dec<T>()`,
/// `@a.b<T>()`, `@(dec())`), or -1. Calls and type arguments are peeled until an `@` or a
/// member chain is reached; an enclosing `@(...)` returns the index before its `@`.
function decoratorBefore(tokens, j) {
  let k = j;
  for (;;) {
    if (tokens[k]?.value === ')') {
      const open = openBefore(tokens, k, '(', ')');
      if (open < 0) return -1;
      k = open - 1;
      if (tokens[k]?.value === '>') {
        const angle = openBefore(tokens, k, '<', '>');
        if (angle < 0) return -1;
        k = angle - 1;
      }
      continue;
    }
    if (tokens[k]?.value === '@') return k - 1;
    if (tokens[k]?.kind === 'ident') {
      while (k >= 2 && tokens[k - 1]?.value === '.' && tokens[k - 2]?.kind === 'ident') k -= 2;
      if (tokens[k - 1]?.value === '@') return k - 2;
      return -1;
    }
    return -1;
  }
}

/// Whether the name at `at` followed by a parameter list (`<T>` type parameters allowed) is a
/// class method: the tokens after the closing `)` are a body `{` or a return type `:`.
function methodShapeAfterAs(tokens, at) {
  const after = afterParamList(tokens, at);
  return after?.value === '{' || after?.value === ':';
}

/// Whether the class whose body opens at `owner` is ambient (`declare class ...`), directly or
/// inside an ambient namespace or module block.
function ambientClass(tokens, owner, enclosing) {
  const keyword = classKeyword(tokens, owner);
  if (keyword < 0) return false;
  for (let j = keyword - 1; j >= 0 && tokens[j].kind === 'ident'; j--) {
    if (tokens[j].value === 'declare') return true;
    if (!['export', 'default', 'abstract', 'async'].includes(tokens[j].value)) break;
  }
  const container = enclosing[keyword];
  return container >= 0 && ambientContainer(tokens, container, enclosing);
}

/// Whether the brace at `open` is a `declare namespace`/`module`/`global` block, or sits inside
/// one.
function ambientContainer(tokens, open, enclosing) {
  const before = tokens[open - 1];
  let keyword = -1;
  if (before?.kind === 'ident' && ['namespace', 'module', 'global'].includes(before.value)) {
    keyword = open - 1;
  } else if (before?.kind === 'ident' && tokens[open - 2]?.kind === 'ident') {
    if (['namespace', 'module'].includes(tokens[open - 2].value)) keyword = open - 2;
  } else if (before?.kind === 'string' && tokens[open - 2]?.value === 'module') {
    keyword = open - 2;
  }
  const outer = enclosing[open];
  if (keyword < 0)
    return outer !== undefined && outer >= 0 && ambientContainer(tokens, outer, enclosing);
  for (let j = keyword - 1; j >= 0 && tokens[j].kind === 'ident'; j--) {
    if (tokens[j].value === 'declare') return true;
    if (!['export', 'default'].includes(tokens[j].value)) break;
  }
  return outer !== undefined && outer >= 0 && ambientContainer(tokens, outer, enclosing);
}

/// The token after the parameter list of a member name at `at` (`<T>` type parameters allowed),
/// or undefined when no parameter list closes there.
function afterParamList(tokens, at) {
  let j = at + 1;
  if (tokens[j]?.value === '<') {
    let angles = 0;
    for (; j < tokens.length; j++) {
      if (tokens[j].value === '<') angles++;
      else if (tokens[j].value === '>') {
        angles--;
        if (angles === 0) {
          j++;
          break;
        }
      }
    }
  }
  if (tokens[j]?.value !== '(') return undefined;
  const close = closeAfter(tokens, j, '(', ')');
  if (close < 0) return undefined;
  return tokens[close + 1];
}

/// Whether the `as` at `k` names a type reference right after an assertion keyword
/// (`value as as<string>`): the preceding `as` must itself be an assertion keyword, not the
/// type name of an earlier assertion (`value as as as string`).
function typeNameAs(tokens, k) {
  if (tokens[k]?.value !== 'as' || tokens[k - 1]?.value !== 'as') return false;
  if (isMemberName(tokens, k - 1) || declarationNamedAs(tokens, k - 1)) return false;
  if (!endsExpression(tokens, k - 2)) return false;
  return !typeNameAs(tokens, k - 1);
}

/// Every assertion in one source file as `{ key, line }`, with its stable baseline key.
export function sitesOf(source, { jsx = false } = {}) {
  const tokens = tokenize(source, { jsx });
  const enclosing = new Array(tokens.length);
  const braces = [];
  for (let j = 0; j < tokens.length; j++) {
    const token = tokens[j];
    if (token.value === '}') braces.pop();
    enclosing[j] = braces.at(-1) ?? -1;
    if (token.value === '{' || token.value === '${') braces.push(j);
  }
  const found = [];
  const newlines = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '\r' && source[i + 1] === '\n') continue;
    if (ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029') newlines.push(i);
  }
  const lineOf = (pos) => {
    let low = 0;
    let high = newlines.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (newlines[mid] < pos) low = mid + 1;
      else high = mid;
    }
    return low + 1;
  };
  for (let k = 0; k < tokens.length; k++) {
    const token = tokens[k];
    if (token.kind === 'ident' && token.value === 'as') {
      if (token.jsxAttr) continue;
      // `as` is not an AsExpression across a line break: ASI ends the previous statement.
      if (token.nl) continue;
      const next = tokens[k + 1];
      if (next?.value === 'const' || next?.value === '=' || next?.value === ':') continue;
      if (memberNamedAs(tokens, k, enclosing)) continue;
      if (declarationNamedAs(tokens, k)) continue;
      const previous = tokens[k - 1];
      if (previous?.value === '}' && isBlockBrace(tokens, k - 1)) continue;
      if (previous?.value === ')' && isControlParen(tokens, k - 1)) continue;
      // `value as as<string>`: the `as` is the type reference's name, not a new assertion.
      // `value as as as string` has an assertion keyword after the type, so only the `as`
      // directly after an assertion keyword names the type.
      if (typeNameAs(tokens, k)) continue;
      if (!endsExpression(tokens, k - 1) || !startsType(next)) continue;
      if (aliasAs(tokens, k, enclosing) || mappedTypeAs(tokens, k, enclosing)) continue;
      if (next.value === '${') {
        // A template literal type's interpolation tokens are part of its type; inner `as`
        // inside an expression template is scanned separately.
        const end = templateTypeEnd(tokens, k + 1);
        if (end < 0) continue;
        found.push({
          key: `as ${render(typeAfter(tokens, k + 1))}`,
          line: lineOf(token.pos),
        });
        k = end;
        continue;
      }
      found.push({ key: `as ${render(typeAfter(tokens, k + 1))}`, line: lineOf(token.pos) });
    } else if (token.kind === 'punct' && token.value === '!') {
      if (token.jsxAttr) continue;
      if (token.nl) continue; // prefix negation of the next statement
      if (!endsExpression(tokens, k - 1)) continue;
      const previous = tokens[k - 1];
      if (previous.value === ')' && isControlParen(tokens, k - 1)) continue; // prefix negation
      if (previous.value === '}' && isBlockBrace(tokens, k - 1)) continue;
      const next = tokens[k + 1];
      // A class field's definite assignment (`field!;`, `field!: T`, `field! = 1;`), with or
      // without modifiers, is a declaration rather than a non-null assertion on a value.
      if (classFieldBang(tokens, k, enclosing, next)) continue;
      if (next?.value === ':' && !ternaryBefore(tokens, k) && definiteAssignment(tokens, k)) {
        continue; // definite assignment
      }
      const key = postfixKey(tokens, k);
      if (key) found.push({ key, line: lineOf(token.pos) });
    } else if (token.kind === 'punct' && token.value === '<' && !jsx && !token.jsxAttr) {
      const angle = angleAssertion(tokens, k, enclosing);
      if (!angle) continue;
      found.push({ key: angle.key, line: lineOf(token.pos) });
      k = angle.close;
    }
  }
  return found;
}

/// The baseline keys in one source file.
export function assertionsOf(source, options) {
  return sitesOf(source, options).map((site) => site.key);
}

function sourceFiles(root) {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && SOURCE.test(entry.name) && !SKIPPED.test(entry.name)) {
        files.push(path);
      }
    }
  };
  for (const tree of SOURCE_TREES) {
    const dir = join(root, tree);
    if (existsSync(dir)) walk(dir);
  }
  return files.sort();
}

/// Every assertion under a repository root as `{ file, key, line }`, sorted by file and line.
export function sites(root) {
  const trees = SOURCE_TREES.filter((tree) => existsSync(join(root, tree)));
  if (trees.length === 0) throw new Error(`No reviewed source trees under ${root}`);
  const found = [];
  for (const absolute of sourceFiles(root)) {
    const file = relative(root, absolute).split(sep).join('/');
    const jsx = file.endsWith('.tsx');
    for (const site of sitesOf(readFileSync(absolute, 'utf8'), { jsx })) {
      found.push({ file, ...site });
    }
  }
  return found;
}

/// The assertions under a repository root, as `{ file: { key: count } }`, sorted.
export function scan(root) {
  const counts = {};
  for (const { file, key } of sites(root)) {
    counts[file] ??= {};
    counts[file][key] = (counts[file][key] ?? 0) + 1;
  }
  const sorted = {};
  for (const file of Object.keys(counts).sort()) {
    sorted[file] = {};
    for (const key of Object.keys(counts[file]).sort()) sorted[file][key] = counts[file][key];
  }
  return sorted;
}

export function readBaseline(path) {
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, 'utf8'));
}

/// Documented justified exceptions: `{ file, assertion, count?, reason }`. An exception grants
/// `count` (default 1) further assertions with that key in that file.
export function readExceptions(path) {
  if (!existsSync(path)) return [];
  const entries = JSON.parse(readFileSync(path, 'utf8'));
  if (!Array.isArray(entries)) throw new Error(`${path} must hold an array`);
  return entries.map((entry) => {
    if (
      typeof entry?.file !== 'string' ||
      typeof entry?.assertion !== 'string' ||
      typeof entry?.reason !== 'string' ||
      entry.reason.trim() === ''
    ) {
      throw new Error(`${path}: every exception needs file, assertion and a reason`);
    }
    const count = entry.count ?? 1;
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`${path}: ${entry.file} ${entry.assertion} needs a positive count`);
    }
    return { ...entry, count };
  });
}

export function exceptionCounts(entries) {
  const counts = {};
  for (const { file, assertion, count } of entries) {
    counts[file] ??= {};
    counts[file][assertion] = (counts[file][assertion] ?? 0) + count;
  }
  return counts;
}

/// Assertions present beyond the baseline and exception allowance, grouped by file and key.
export function newAssertions(actual, baseline, exceptions) {
  const allowed = {};
  const add = (source) => {
    for (const [file, keys] of Object.entries(source)) {
      allowed[file] ??= {};
      for (const [key, count] of Object.entries(keys)) {
        allowed[file][key] = (allowed[file][key] ?? 0) + count;
      }
    }
  };
  add(baseline);
  add(exceptionCounts(exceptions));
  const fresh = {};
  for (const [file, keys] of Object.entries(actual)) {
    for (const [key, count] of Object.entries(keys)) {
      const extra = count - (allowed[file]?.[key] ?? 0);
      if (extra > 0) {
        fresh[file] ??= {};
        fresh[file][key] = extra;
      }
    }
  }
  return fresh;
}

/// The baseline to commit: current counts with the documented exceptions carved out.
export function buildBaseline(actual, exceptions) {
  const allowed = exceptionCounts(exceptions);
  const baseline = {};
  for (const [file, keys] of Object.entries(actual)) {
    for (const [key, count] of Object.entries(keys)) {
      const left = count - (allowed[file]?.[key] ?? 0);
      if (left > 0) {
        baseline[file] ??= {};
        baseline[file][key] = left;
      }
    }
  }
  return baseline;
}

/// The baseline file in the form biome formats JSON: one source file per line, with its keys
/// inline while they fit within the formatter's line width and expanded otherwise.
function serialiseBaseline(baseline) {
  const files = Object.entries(baseline).map(([file, keys]) => {
    const entries = Object.entries(keys).map(([key, count]) => `${JSON.stringify(key)}: ${count}`);
    const inline = `  ${JSON.stringify(file)}: { ${entries.join(', ')} }`;
    if (inline.length < 100) return inline;
    const body = entries.map((entry) => `    ${entry}`).join(',\n');
    return `  ${JSON.stringify(file)}: {\n${body}\n  }`;
  });
  return `{\n${files.join(',\n')}\n}\n`;
}

function parseArgs(argv) {
  const args = { root: null, baseline: null, exceptions: null, update: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--update') args.update = true;
    else if (arg === '--baseline') args.baseline = argv[++i];
    else if (arg === '--exceptions') args.exceptions = argv[++i];
    else if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}`);
    else if (args.root === null) args.root = arg;
    else throw new Error(`Unexpected argument ${arg}`);
  }
  const root = resolve(args.root ?? resolve(import.meta.dirname, '..'));
  return {
    root,
    update: args.update,
    baseline: resolve(args.baseline ?? join(root, 'scripts/type-assertions.baseline.json')),
    exceptions: resolve(args.exceptions ?? join(root, 'scripts/type-assertions.exceptions.json')),
  };
}

function main() {
  const { root, update, baseline, exceptions: exceptionsPath } = parseArgs(process.argv.slice(2));
  const actual = scan(root);
  const documented = readExceptions(exceptionsPath);
  if (update) {
    const next = buildBaseline(actual, documented);
    writeFileSync(baseline, serialiseBaseline(next));
    const total = Object.values(next).reduce(
      (sum, keys) => sum + Object.values(keys).reduce((a, b) => a + b, 0),
      0,
    );
    console.log(`Recorded ${total} assertions in ${relative(root, baseline) || baseline}.`);
    return;
  }
  const fresh = newAssertions(actual, readBaseline(baseline), documented);
  const placed = sites(root);
  const lines = [];
  let total = 0;
  for (const [file, keys] of Object.entries(fresh)) {
    for (const [key, count] of Object.entries(keys)) {
      total += count;
      const at = placed.filter((one) => one.file === file && one.key === key);
      const where =
        at.length > 0
          ? ` at line${at.length > 1 ? 's' : ''} ${at.map((one) => one.line).join(', ')}`
          : '';
      const over =
        at.length > count ? ` (${count} over baseline)` : count > 1 ? ` (x${count})` : '';
      lines.push(`${file}: ${key}${where}${over}`);
    }
  }
  if (total === 0) return;
  const shown = lines.slice(0, 10);
  if (lines.length > shown.length) shown.push(`... and ${lines.length - shown.length} more`);
  console.error(`New type or non-null assertions not in the baseline:\n${shown.join('\n')}`);
  console.error(
    '\nPrefer narrowing, a guard or a parser over an assertion. If the assertion is necessary,' +
      ' record it with a reason in scripts/type-assertions.exceptions.json; an approved rewrite' +
      ' regenerates the baseline with `node scripts/type-assertions.mjs --update`.',
  );
  process.exit(1);
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(`type-assertions: ${error.message}`);
    process.exit(1);
  }
}
