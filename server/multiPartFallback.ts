/**
 * Multi-Part Direct Fallback Resolver
 *
 * Ensures compound/multi-part user questions (e.g., "What is 17 * 24, and what is the capital of Japan?")
 * are never truncated to a single sub-answer when resilient/offline fallback runs.
 */

import { evaluateSafeMathExpression } from '../src/lib/safeMathEvaluator';

const COUNTRY_CAPITALS: Array<{ pattern: RegExp; answer: string }> = [
  { pattern: /\bcapital\s+of\s+france\b/i, answer: '**Paris** is the capital and largest city of France.' },
  { pattern: /\bcapital\s+of\s+india\b/i, answer: '**New Delhi** is the capital of India.' },
  { pattern: /\bcapital\s+of\s+japan\b/i, answer: '**Tokyo** is the capital of Japan.' },
  { pattern: /\bcapital\s+of\s+(?:the\s+)?(?:uk|united\s+kingdom|britain)\b/i, answer: '**London** is the capital of the United Kingdom.' },
  { pattern: /\bcapital\s+of\s+(?:the\s+)?(?:usa|us|united\s+states|america)\b/i, answer: '**Washington, D.C.** is the capital of the United States.' },
  { pattern: /\bcapital\s+of\s+germany\b/i, answer: '**Berlin** is the capital of Germany.' },
  { pattern: /\bcapital\s+of\s+italy\b/i, answer: '**Rome** is the capital of Italy.' },
  { pattern: /\bcapital\s+of\s+spain\b/i, answer: '**Madrid** is the capital of Spain.' },
  { pattern: /\bcapital\s+of\s+china\b/i, answer: '**Beijing** is the capital of China.' },
  { pattern: /\bcapital\s+of\s+canada\b/i, answer: '**Ottawa** is the capital of Canada.' },
  { pattern: /\bcapital\s+of\s+australia\b/i, answer: '**Canberra** is the capital of Australia.' },
  { pattern: /\bcapital\s+of\s+brazil\b/i, answer: '**Brasília** is the capital of Brazil.' },
  { pattern: /\bcapital\s+of\s+south\s+korea\b/i, answer: '**Seoul** is the capital of South Korea.' },
  { pattern: /\bcapital\s+of\s+russia\b/i, answer: '**Moscow** is the capital of Russia.' },
  { pattern: /\bcapital\s+of\s+egypt\b/i, answer: '**Cairo** is the capital of Egypt.' },
  { pattern: /\bcapital\s+of\s+mexico\b/i, answer: '**Mexico City** is the capital of Mexico.' },
];

export interface DirectPartMatch {
  index: number;
  answer: string;
}

function formatNumericResult(val: number): string {
  return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(6)));
}

function isDateOrRatioExpression(expr: string, fullText: string, start: number, end: number): boolean {
  const compact = expr.replace(/\s+/g, '');
  if (compact === '24/7') return true;
  if (/^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(compact)) return true;
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(compact)) return true;
  // Reject bare "M/D" immediately preceded or followed by "/digits" (part of date)
  const before = fullText.slice(Math.max(0, start - 5), start);
  const after = fullText.slice(end, Math.min(fullText.length, end + 6));
  if (/\/\d+$/.test(before) || /^\/\d+/.test(after)) return true;
  // Reject month/day style ratios preceded by "on " or "date "
  if (/^\d{1,2}\/\d{1,2}$/.test(compact) && /\b(?:on|date|since|by|from|until)\s*$/i.test(before)) {
    return true;
  }
  return false;
}

/**
 * Evaluates all arithmetic expressions and known direct factual sub-questions in a prompt,
 * preserving their original order so multi-part questions are answered completely.
 */
export function resolveMultiPartDirectAnswers(input: string): string | null {
  const clean = String(input || '').trim();
  if (!clean) return null;

  const matches: DirectPartMatch[] = [];
  const seenAnswers = new Set<string>();
  const usedSpans: Array<[number, number]> = [];

  const overlapsSpan = (start: number, end: number): boolean =>
    usedSpans.some(([s, e]) => start < e && end > s);

  const pushUnique = (index: number, answer: string, span?: [number, number]) => {
    const key = answer.trim().toLowerCase();
    if (!key || seenAnswers.has(key)) return;
    if (span && overlapsSpan(span[0], span[1])) return;
    seenAnswers.add(key);
    if (span) usedSpans.push(span);
    matches.push({ index, answer });
  };

  // 1. Match full multi-operator arithmetic expressions with safe recursive-descent evaluation
  //    (no eval/new Function). Excludes bare "%" so "50% 200" is never parsed as modulo.
  const exprRegex =
    /(?:^|(?<=[^\w.]))(?:\(\s*)*-?\d+(?:\.\d+)?(?:\s*\))?(?:\s*(?:\*\*|\*|\+|\/|×|÷|\^|\s-\s|\s[xX]\s)\s*(?:\(\s*)*-?\d+(?:\.\d+)?(?:\s*\))*)+(?=$|[^\w.])/g;

  let m: RegExpExecArray | null;
  while ((m = exprRegex.exec(clean)) !== null) {
    let rawExpr = m[0].trim();
    let start = m.index + m[0].indexOf(rawExpr);
    // Trim unbalanced surrounding parentheses from prose like "(what is 5 + 3)"
    const countChar = (str: string, ch: string) => {
      let n = 0;
      for (const c of str) if (c === ch) n += 1;
      return n;
    };
    while (rawExpr.startsWith('(') && countChar(rawExpr, '(') > countChar(rawExpr, ')')) {
      rawExpr = rawExpr.slice(1).trimStart();
      start += 1;
    }
    while (rawExpr.endsWith(')') && countChar(rawExpr, ')') > countChar(rawExpr, '(')) {
      rawExpr = rawExpr.slice(0, -1).trimEnd();
    }
    const end = start + rawExpr.length;
    if (!rawExpr || !/[*+/×÷^xX-]/.test(rawExpr) || isDateOrRatioExpression(rawExpr, clean, start, end)) continue;

    // Normalize display symbols to parser operators
    const parserExpr = rawExpr
      .replace(/×/g, '*')
      .replace(/÷/g, '/')
      .replace(/\s+[xX]\s+/g, ' * ');

    const displayExpr = rawExpr
      .replace(/\s+/g, ' ')
      .replace(/\s*\*\*\s*/g, ' ^ ')
      .replace(/\s*\*\s*/g, ' × ')
      .replace(/\s+[xX]\s+/g, ' × ')
      .replace(/\s*\/\s*/g, ' ÷ ')
      .replace(/\s*÷\s*/g, ' ÷ ')
      .replace(/\s*×\s*/g, ' × ')
      .replace(/\s*\+\s*/g, ' + ')
      .replace(/\s+-\s+/g, ' - ')
      .trim();

    try {
      const resultVal = evaluateSafeMathExpression(parserExpr);
      if (Number.isFinite(resultVal)) {
        pushUnique(start, `**${displayExpr} = ${formatNumericResult(resultVal)}**`, [start, end]);
      }
    } catch {
      // Ignore malformed/unbalanced expressions or division by zero
    }
  }

  // 2. Always run global tight subtraction matching (e.g. "100-45") deduped by character span
  const tightSubRegex =
    /(?:^|(?:,|;\s*|\b(?:what\s+is|calculate|compute|solve|evaluate|and|plus)\s+))\s*(-?\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)(?=$|[\s?,.;!])/gi;
  let ts: RegExpExecArray | null;
  while ((ts = tightSubRegex.exec(clean)) !== null) {
    const subMatch = `${ts[1]}-${ts[2]}`;
    const numStart = ts.index + ts[0].lastIndexOf(ts[1]);
    const numEnd = ts.index + ts[0].length;
    if (overlapsSpan(numStart, numEnd)) continue;
    if (isDateOrRatioExpression(subMatch, clean, numStart, numEnd)) continue;
    const a = Number.parseFloat(ts[1]);
    const b = Number.parseFloat(ts[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const res = a - b;
      pushUnique(numStart, `**${a} - ${b} = ${formatNumericResult(res)}**`, [numStart, numEnd]);
    }
  }

  // 3. Match country capitals
  for (const entry of COUNTRY_CAPITALS) {
    const hit = entry.pattern.exec(clean);
    if (hit) {
      pushUnique(hit.index, entry.answer);
    }
  }

  // 3. Match common direct factual questions
  const speedHit = /\bspeed\s+of\s+light\b/i.exec(clean);
  if (speedHit) {
    pushUnique(
      speedHit.index,
      'The speed of light in a vacuum (*c*) is exactly **299,792,458 meters per second** (approximately **3.00 × 10⁸ m/s**).'
    );
  }

  const photoHit = /\bphotosynthesis\b/i.exec(clean);
  if (photoHit) {
    pushUnique(
      photoHit.index,
      '**Photosynthesis** is the biological process by which green plants, algae, and certain bacteria convert light energy into chemical energy (glucose) using carbon dioxide and water, releasing oxygen (`6CO₂ + 6H₂O + Light Energy → C₆H₁₂O₆ + 6O₂`).'
    );
  }

  if (matches.length === 0) return null;

  // Preserve the exact order in which the user asked each sub-question
  matches.sort((a, b) => a.index - b.index);

  if (matches.length === 1) {
    return matches[0].answer;
  }

  return matches.map((item) => `- ${item.answer}`).join('\n');
}

/**
 * System prompt directive that guarantees LLMs answer every sub-question in multi-part prompts.
 */
export const MULTI_PART_COMPLETENESS_DIRECTIVE =
  '\n\n[MULTI-PART PROMPT COMPLETENESS RULE]\n' +
  '- If the user asks multiple questions or includes multiple tasks in one message (for example, a calculation AND a factual question, or several bulleted items), you MUST answer EVERY single part clearly and completely.\n' +
  '- Never drop, skip, or silently omit any sub-question, calculation, or constraint.';
