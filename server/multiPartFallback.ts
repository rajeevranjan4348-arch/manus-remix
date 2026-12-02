/**
 * Multi-Part Direct Fallback Resolver
 *
 * Ensures compound/multi-part user questions (e.g., "What is 17 * 24, and what is the capital of Japan?")
 * are never truncated to a single sub-answer when resilient/offline fallback runs.
 */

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

/**
 * Evaluates all arithmetic expressions and known direct factual sub-questions in a prompt,
 * preserving their original order so multi-part questions are answered completely.
 */
export function resolveMultiPartDirectAnswers(input: string): string | null {
  const clean = String(input || '').trim();
  if (!clean) return null;

  const matches: DirectPartMatch[] = [];
  const seenAnswers = new Set<string>();

  const pushUnique = (index: number, answer: string) => {
    const key = answer.trim().toLowerCase();
    if (!key || seenAnswers.has(key)) return;
    seenAnswers.add(key);
    matches.push({ index, answer });
  };

  // 1. Find ALL binary arithmetic expressions anywhere in the prompt (not anchored to end-of-string).
  // Require spaces around `-` or `x` to avoid matching hyphenated words or dimensions unless clear.
  const mathRegex =
    /(?:^|[^\w.])(-?\d+(?:\.\d+)?)\s*(?:(\*|\+|\/|×|÷|\^|%)|(?:\s+([xX-])\s+))\s*(-?\d+(?:\.\d+)?)(?=$|[^\w.])/g;

  let m: RegExpExecArray | null;
  while ((m = mathRegex.exec(clean)) !== null) {
    const a = Number.parseFloat(m[1]);
    const op = (m[2] || m[3] || '').toLowerCase();
    const b = Number.parseFloat(m[4]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || !op) continue;

    let resultVal: number | null = null;
    let symbol = op;
    if (op === '+') {
      resultVal = a + b;
    } else if (op === '-') {
      resultVal = a - b;
    } else if (op === '*' || op === 'x' || op === '×') {
      resultVal = a * b;
      symbol = '×';
    } else if ((op === '/' || op === '÷') && b !== 0) {
      resultVal = Number((a / b).toFixed(6));
      symbol = '÷';
    } else if (op === '^') {
      resultVal = Math.pow(a, b);
    } else if (op === '%' && b !== 0) {
      resultVal = a % b;
    }

    if (resultVal !== null && Number.isFinite(resultVal)) {
      const formattedResult = Number.isInteger(resultVal)
        ? String(resultVal)
        : String(Number(resultVal.toFixed(6)));
      pushUnique(m.index, `**${a} ${symbol} ${b} = ${formattedResult}**`);
    }
  }

  // Also handle tight subtraction like "100-45" when prompted with math verbs or alone
  if (matches.length === 0) {
    const tightSub = clean.match(
      /(?:^|\b(?:what\s+is|calculate|compute|solve|evaluate)\s+)(-?\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)(?=$|[\s?,.;!])/i
    );
    if (tightSub && typeof tightSub.index === 'number') {
      const a = Number.parseFloat(tightSub[1]);
      const b = Number.parseFloat(tightSub[2]);
      if (Number.isFinite(a) && Number.isFinite(b)) {
        const res = a - b;
        pushUnique(tightSub.index, `**${a} - ${b} = ${Number.isInteger(res) ? res : Number(res.toFixed(6))}**`);
      }
    }
  }

  // 2. Match country capitals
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
