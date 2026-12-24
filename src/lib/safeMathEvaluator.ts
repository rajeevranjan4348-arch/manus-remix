/**
 * Safe Zero-Eval Mathematical Expression Evaluator
 *
 * Evaluates standard arithmetic and scientific expressions using a strict
 * tokenizer + recursive-descent parser with bounded depth and zero dynamic
 * code execution (`eval` / `new Function`).
 */

type TokenType = 'number' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma';

interface Token {
  type: TokenType;
  value: string;
}

const MAX_EXPRESSION_LENGTH = 512;
const MAX_PARSE_DEPTH = 48;

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  e: Math.E,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sqrt: (x) => Math.sqrt(x),
  abs: (x) => Math.abs(x),
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  asin: (x) => Math.asin(x),
  acos: (x) => Math.acos(x),
  atan: (x) => Math.atan(x),
  log: (x) => Math.log(x),
  log10: (x) => Math.log10(x),
  exp: (x) => Math.exp(x),
  floor: (x) => Math.floor(x),
  ceil: (x) => Math.ceil(x),
  round: (x) => Math.round(x),
  pow: (a, b) => Math.pow(a, b),
  min: (...xs) => {
    if (xs.length === 0) throw new Error('min requires at least one argument');
    return Math.min(...xs);
  },
  max: (...xs) => {
    if (xs.length === 0) throw new Error('max requires at least one argument');
    return Math.max(...xs);
  },
};

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Number literal (supports decimals and scientific notation like 1.5e-3)
    if (/[0-9.]/.test(ch)) {
      const start = i;
      let sawDot = ch === '.';
      i++;
      while (i < input.length) {
        const c = input[i];
        if (/[0-9]/.test(c)) {
          i++;
        } else if (c === '.' && !sawDot) {
          sawDot = true;
          i++;
        } else if ((c === 'e' || c === 'E') && i > start) {
          i++;
          if (i < input.length && (input[i] === '+' || input[i] === '-')) {
            i++;
          }
          const expStart = i;
          while (i < input.length && /[0-9]/.test(input[i])) i++;
          if (i === expStart) {
            throw new Error('Malformed scientific notation exponent');
          }
          break;
        } else {
          break;
        }
      }
      const rawNum = input.slice(start, i);
      if (rawNum === '.' || !Number.isFinite(Number(rawNum))) {
        throw new Error(`Invalid numeric literal: ${rawNum}`);
      }
      tokens.push({ type: 'number', value: rawNum });
      continue;
    }

    // Identifier (strict allowlist of constants and math functions)
    if (/[a-zA-Z]/.test(ch)) {
      const start = i;
      i++;
      while (i < input.length && /[a-zA-Z0-9]/.test(input[i])) i++;
      const ident = input.slice(start, i).toLowerCase();
      if (
        !Object.prototype.hasOwnProperty.call(CONSTANTS, ident) &&
        !Object.prototype.hasOwnProperty.call(FUNCTIONS, ident)
      ) {
        throw new Error(`Disallowed identifier: ${ident}`);
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }

    // Exponentiation `**`
    if (ch === '*' && input[i + 1] === '*') {
      tokens.push({ type: 'op', value: '^' });
      i += 2;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '%' || ch === '^') {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(' });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')' });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ',' });
      i++;
      continue;
    }

    throw new Error(`Unsupported character in expression: ${ch}`);
  }

  return tokens;
}

export function evaluateSafeMathExpression(rawExpression: string): number {
  const expr = String(rawExpression || '').trim();
  if (!expr) {
    throw new Error('Expression must not be empty');
  }
  if (expr.length > MAX_EXPRESSION_LENGTH) {
    throw new Error('Expression exceeds maximum supported length');
  }

  const tokens = tokenize(expr);
  if (tokens.length === 0) {
    throw new Error('Expression contains no tokens');
  }

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseExpression = (depth: number): number => {
    if (depth > MAX_PARSE_DEPTH) throw new Error('Expression nesting too deep');
    let left = parseTerm(depth + 1);
    while (peek()?.type === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume().value;
      const right = parseTerm(depth + 1);
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (depth: number): number => {
    if (depth > MAX_PARSE_DEPTH) throw new Error('Expression nesting too deep');
    let left = parseUnary(depth + 1);
    while (
      peek()?.type === 'op' &&
      (peek()!.value === '*' || peek()!.value === '/' || peek()!.value === '%')
    ) {
      const op = consume().value;
      const right = parseUnary(depth + 1);
      if (op === '*') left *= right;
      else if (op === '/') {
        if (right === 0) throw new Error('Division by zero');
        left /= right;
      } else {
        if (right === 0) throw new Error('Modulo by zero');
        left %= right;
      }
    }
    return left;
  };

  const parseUnary = (depth: number): number => {
    if (depth > MAX_PARSE_DEPTH) throw new Error('Expression nesting too deep');
    if (peek()?.type === 'op' && (peek()!.value === '+' || peek()!.value === '-')) {
      const op = consume().value;
      const val = parseUnary(depth + 1);
      return op === '-' ? -val : val;
    }
    return parsePower(depth + 1);
  };

  const parsePower = (depth: number): number => {
    if (depth > MAX_PARSE_DEPTH) throw new Error('Expression nesting too deep');
    const base = parsePrimary(depth + 1);
    if (peek()?.type === 'op' && peek()!.value === '^') {
      consume();
      const exponent = parseUnary(depth + 1); // right-associative and supports unary exponents like 2^-3
      return Math.pow(base, exponent);
    }
    return base;
  };

  const parsePrimary = (depth: number): number => {
    if (depth > MAX_PARSE_DEPTH) throw new Error('Expression nesting too deep');
    const tok = peek();
    if (!tok) {
      throw new Error('Unexpected end of expression');
    }

    if (tok.type === 'number') {
      consume();
      return Number(tok.value);
    }

    if (tok.type === 'ident') {
      consume();
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, tok.value) && peek()?.type !== 'lparen') {
        return CONSTANTS[tok.value];
      }
      const fn = Object.prototype.hasOwnProperty.call(FUNCTIONS, tok.value)
        ? FUNCTIONS[tok.value]
        : undefined;
      if (!fn) {
        throw new Error(`Unknown function: ${tok.value}`);
      }
      if (peek()?.type !== 'lparen') {
        throw new Error(`Expected '(' after function ${tok.value}`);
      }
      consume(); // '('
      const args: number[] = [];
      if (peek()?.type !== 'rparen') {
        args.push(parseExpression(depth + 1));
        while (peek()?.type === 'comma') {
          consume();
          args.push(parseExpression(depth + 1));
        }
      }
      if (peek()?.type !== 'rparen') {
        throw new Error(`Missing closing ')' for function ${tok.value}`);
      }
      consume(); // ')'
      return fn(...args);
    }

    if (tok.type === 'lparen') {
      consume();
      const val = parseExpression(depth + 1);
      if (peek()?.type !== 'rparen') {
        throw new Error("Missing closing ')'");
      }
      consume();
      return val;
    }

    throw new Error(`Unexpected token: ${tok.value}`);
  };

  const result = parseExpression(0);
  if (pos < tokens.length) {
    throw new Error(`Unexpected trailing token: ${tokens[pos].value}`);
  }
  if (typeof result !== 'number' || !Number.isFinite(result)) {
    throw new Error('Calculation resulted in undefined or non-finite number');
  }
  return result;
}
