/**
 * Deterministic build-error classification shared by the browser and the
 * Work Mode backend. It explains a real error and proposes a minimal fix; it
 * never claims the error was fixed.
 */

export type BuildErrorCode =
  | 'MISSING_DEPENDENCY'
  | 'BROKEN_IMPORT'
  | 'TYPE_ERROR'
  | 'SYNTAX_ERROR'
  | 'PORT_CONFLICT'
  | 'MISSING_SCRIPT'
  | 'PERMISSION'
  | 'NETWORK'
  | 'DATABASE'
  | 'AUTH'
  | 'BUILD_CONFIG'
  | 'RUNTIME'
  | 'UNKNOWN';

export interface BuildErrorAnalysis {
  code: BuildErrorCode;
  title: string;
  rootCause: string;
  evidence: string[];
  fixSteps: string[];
  suggestedCommands: string[];
  safeToAutoApply: boolean;
  confidence: number;
  fixed: false;
}

interface Rule {
  code: BuildErrorCode;
  pattern: RegExp;
  title: string;
  rootCause: string;
  fixSteps: string[];
  commands?: string[];
  safe?: boolean;
}

const RULES: Rule[] = [
  {
    code: 'BROKEN_IMPORT',
    pattern: /(failed to resolve import|module not found).*?['"](\.[^'"]+)['"]/i,
    title: 'Imported file path does not exist',
    rootCause: 'A relative import points at a missing or mis-cased file.',
    fixSteps: [
      'Create the missing module or correct the import path.',
      'Match the file casing exactly; Linux builds are case-sensitive.',
      'Re-run the build.',
    ],
  },
  {
    code: 'MISSING_DEPENDENCY',
    pattern: /(cannot find module|module not found|failed to resolve import|could not resolve dependency|ERR_MODULE_NOT_FOUND)\s*['"]?([^'"\n]+)?/i,
    title: 'A required package is missing',
    rootCause: 'The project imports a package that is not installed or is not declared in package.json.',
    fixSteps: [
      'Read the exact import/package name from the error.',
      'Install only that package in the project directory.',
      'Restart the dev server and re-run the build.',
    ],
    safe: false,
  },
  {
    code: 'MISSING_SCRIPT',
    pattern: /missing script:\s*"?([\w:-]+)"?/i,
    title: 'package.json is missing a script',
    rootCause: 'The command references a script that package.json does not define.',
    fixSteps: ['Add the referenced script to package.json.', 'Re-run the command.'],
  },
  {
    code: 'PORT_CONFLICT',
    pattern: /(EADDRINUSE|address already in use|port \d+ is already in use)/i,
    title: 'Preview port is already occupied',
    rootCause: 'Another process is listening on the configured port.',
    fixSteps: [
      'Stop the stale dev-server process.',
      'Restart on the same port.',
      'If the port cannot be freed, choose a documented alternate port.',
    ],
    commands: ['kill $(lsof -t -i:3000)'],
  },
  {
    code: 'TYPE_ERROR',
    pattern: /\bTS(\d{4})\b.*?(?:\n|$)/,
    title: 'TypeScript type error',
    rootCause: 'The code does not satisfy its TypeScript types.',
    fixSteps: [
      'Open the file and line reported by TypeScript.',
      'Fix the value/type mismatch with the smallest change.',
      'Run tsc or the build again to confirm zero errors.',
    ],
  },
  {
    code: 'SYNTAX_ERROR',
    pattern: /(SyntaxError|Unexpected token|Unexpected end of input|Parsing error)/i,
    title: 'JavaScript/JSX syntax error',
    rootCause: 'A file contains invalid syntax, often from an unclosed brace or tag.',
    fixSteps: ['Open the reported file/line.', 'Fix the syntax, then rebuild.'],
  },
  {
    code: 'PERMISSION',
    pattern: /(EACCES|EPERM|permission denied)/i,
    title: 'Filesystem permission error',
    rootCause: 'The process tried to write outside the workspace or to a protected path.',
    fixSteps: ['Keep all writes inside the project directory.', 'Do not change host permissions.'],
  },
  {
    code: 'NETWORK',
    pattern: /(ENOTFOUND|ECONNREFUSED|ETIMEDOUT|getaddrinfo|network error|fetch failed)/i,
    title: 'Network or dependency-registry failure',
    rootCause: 'An external host could not be reached from the sandbox.',
    fixSteps: [
      'Confirm the URL/host is correct and allowed.',
      'Retry the request once.',
      'Do not bypass network restrictions; document the blocker instead.',
    ],
  },
  {
    code: 'DATABASE',
    pattern: /(ECONNREFUSED.*(5432|27017)|database .* (connection|connect)|PrismaClientInitializationError|relation .* does not exist|MongoServerError)/i,
    title: 'Database connection or schema error',
    rootCause: 'The app could not connect to the configured database or the expected schema is missing.',
    fixSteps: [
      'Verify DATABASE_URL is set server-side.',
      'Run the documented migration/schema setup.',
      'If no database is configured, switch to the labeled local fallback.',
    ],
  },
  {
    code: 'AUTH',
    pattern: /(auth\/invalid-api-key|invalid api key|unauthorized|401|firebase.*config)/i,
    title: 'Authentication/configuration error',
    rootCause: 'Required provider configuration is missing or invalid.',
    fixSteps: [
      'Check the server-side environment variable names.',
      'Never paste secrets into client code or chat.',
      'Use a labeled local fallback until credentials are configured.',
    ],
  },
  {
    code: 'BUILD_CONFIG',
    pattern: /(vite\.config|next\.config|failed to load config|rollup failed|tailwind.*error)/i,
    title: 'Build configuration error',
    rootCause: 'The bundler configuration is invalid or incompatible with the current stack.',
    fixSteps: ['Open the reported config file.', 'Apply the minimal valid configuration.', 'Rebuild.'],
  },
  {
    code: 'RUNTIME',
    pattern: /(TypeError:|ReferenceError:|is not a function|Cannot read propert)/i,
    title: 'Runtime error in application code',
    rootCause: 'The application threw while executing, usually from undefined data or a wrong assumption.',
    fixSteps: [
      'Open the stack trace and inspect the first application frame.',
      'Guard the missing state/value.',
      'Reload and exercise the same flow again.',
    ],
  },
];

function redact(text: string): string {
  return text
    .replace(/((?:api[_-]?key|token|secret|password|authorization)\s*[=:]\s*)[^\s,;]+/gi, '$1[redacted]')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{8,})\b/g, '[redacted]');
}

function evidenceFor(log: string, pattern: RegExp): string[] {
  const lines = log.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const matched = lines.filter((line) => pattern.test(line)).slice(0, 3);
  return (matched.length > 0 ? matched : lines.slice(0, 3)).map((line) => redact(line).slice(0, 240));
}

export function analyzeBuildFailure(log: string, options: { maxLength?: number } = {}): BuildErrorAnalysis {
  const maxLength = Math.min(60_000, Math.max(200, options.maxLength || 20_000));
  const text = String(log || '').slice(0, maxLength);
  if (!text.trim()) {
    return {
      code: 'UNKNOWN',
      title: 'No error output was captured',
      rootCause: 'The command produced no diagnostics, so no fix can be justified.',
      evidence: [],
      fixSteps: ['Capture the command stdout/stderr and retry the failing step.'],
      suggestedCommands: [],
      safeToAutoApply: false,
      confidence: 0.1,
      fixed: false,
    };
  }

  for (const rule of RULES) {
    if (!rule.pattern.test(text)) continue;
    const match = text.match(rule.pattern);
    const commands = [...(rule.commands || [])];
    if (rule.code === 'MISSING_DEPENDENCY' && match?.[2]) {
      const pkg = match[2].split('/')[0]?.startsWith('@')
        ? match[2].split('/').slice(0, 2).join('/')
        : match[2].split('/')[0];
      if (pkg && /^[@a-z0-9._-]+$/i.test(pkg)) commands.push(`npm install ${pkg}`);
    }
    return {
      code: rule.code,
      title: rule.title,
      rootCause: redact(rule.rootCause),
      evidence: evidenceFor(text, rule.pattern),
      fixSteps: rule.fixSteps.map(redact),
      suggestedCommands: commands.map(redact),
      safeToAutoApply: Boolean(rule.safe),
      confidence: 0.82,
      fixed: false,
    };
  }

  return {
    code: 'UNKNOWN',
    title: 'Unrecognized build failure',
    rootCause: 'The output did not match a known error signature. Inspect the full log before changing code.',
    evidence: evidenceFor(text, /error|fail/i),
    fixSteps: [
      'Read the full command output.',
      'Identify the first application-level error, not later cascade errors.',
      'Apply the smallest fix and re-run the same command.',
    ],
    suggestedCommands: [],
    safeToAutoApply: false,
    confidence: 0.35,
    fixed: false,
  };
}
