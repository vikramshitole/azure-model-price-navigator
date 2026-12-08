// Minimal OData $filter evaluator for the subset used by filterBuilder.js:
//   eq, and, or, parentheses, contains(a, b), startswith(a, b), endswith(a, b), tolower(a),
//   field names and 'string' literals ('' escapes a quote).
// The static (GitHub Pages) build uses it to run the same filters as the live API
// against pre-downloaded JSON dumps.

function lex(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '(' || ch === ')' || ch === ',') { out.push({ t: ch }); i++; continue; }
    if (ch === "'") {
      let s = '';
      i++;
      for (;;) {
        if (i >= src.length) throw new Error('Unterminated string literal in filter');
        if (src[i] === "'") {
          if (src[i + 1] === "'") { s += "'"; i += 2; continue; }
          i++;
          break;
        }
        s += src[i++];
      }
      out.push({ t: 'str', v: s });
      continue;
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (!m) throw new Error(`Unexpected character "${ch}" in filter`);
    out.push({ t: 'id', v: m[0] });
    i += m[0].length;
  }
  return out;
}

const FUNCS = {
  tolower: (a) => String(a ?? '').toLowerCase(),
  contains: (a, b) => String(a ?? '').includes(String(b ?? '')),
  startswith: (a, b) => String(a ?? '').startsWith(String(b ?? '')),
  endswith: (a, b) => String(a ?? '').endsWith(String(b ?? '')),
};

/**
 * Compile an OData filter into a predicate `(item) => boolean`.
 * @param {string} filter
 */
export function compileFilter(filter) {
  const toks = lex(filter);
  let p = 0;
  const peek = () => toks[p];
  const isKw = (kw) => peek()?.t === 'id' && peek().v === kw;
  const expect = (t) => {
    if (peek()?.t !== t) throw new Error(`Expected "${t}" in filter`);
    return toks[p++];
  };

  // value := 'str' | func(args) | field
  function value() {
    const tok = toks[p++];
    if (!tok) throw new Error('Unexpected end of filter');
    if (tok.t === 'str') return () => tok.v;
    if (tok.t !== 'id') throw new Error(`Unexpected "${tok.t}" in filter`);
    if (peek()?.t === '(') {
      const fn = FUNCS[tok.v.toLowerCase()];
      if (!fn) throw new Error(`Unsupported function "${tok.v}"`);
      p++;
      const args = [];
      if (peek()?.t !== ')') {
        args.push(value());
        while (peek()?.t === ',') { p++; args.push(value()); }
      }
      expect(')');
      return (item) => fn(...args.map((a) => a(item)));
    }
    const field = tok.v;
    return (item) => item[field];
  }

  // primary := '(' expr ')' | value ['eq' value]
  function primary() {
    if (peek()?.t === '(') {
      p++;
      const e = orExpr();
      expect(')');
      return e;
    }
    const left = value();
    if (isKw('eq')) {
      p++;
      const right = value();
      return (item) => left(item) === right(item);
    }
    return (item) => Boolean(left(item));
  }

  function andExpr() {
    const parts = [primary()];
    while (isKw('and')) { p++; parts.push(primary()); }
    return parts.length === 1 ? parts[0] : (item) => parts.every((f) => f(item));
  }

  function orExpr() {
    const parts = [andExpr()];
    while (isKw('or')) { p++; parts.push(andExpr()); }
    return parts.length === 1 ? parts[0] : (item) => parts.some((f) => f(item));
  }

  const pred = orExpr();
  if (p !== toks.length) throw new Error('Unexpected trailing tokens in filter');
  return pred;
}
