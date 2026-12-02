/**
 * Deku Computer — virtual sandbox engine.
 *
 * IMPORTANT (honesty contract): everything in this module runs inside the
 * browser as a *simulation*. It never touches the real file system, network,
 * or processes. Commands that are not part of the built-in interpreter are
 * answered with an explicitly labeled `[simulated]` line so the UI can never
 * present a fake result as if something real had executed.
 *
 * The sandbox is owned by Deku (the AI agent). The user may *propose*
 * commands; `reviewProposal` is Deku's policy decision on whether it will be
 * executed, and only approved commands reach `execute`.
 */

export interface SandboxEntry {
  type: 'file' | 'dir';
  content?: string;
}

export interface SandboxExecResult {
  ok: boolean;
  lines: string[];
}

export type ProposalVerdict = 'safe' | 'sandboxed' | 'declined';

export interface ProposalDecision {
  approved: boolean;
  verdict: ProposalVerdict;
  reason: string;
}

export interface SandboxStatusContext {
  taskStatus?: 'idle' | 'running' | 'completed' | 'error';
  stepsTotal?: number;
  stepsRunning?: number;
  stepsCompleted?: number;
  stepsFailed?: number;
}

/** Commands Deku runs immediately without any sandbox side effects. */
const SAFE_READ_ONLY = new Set([
  'help', 'pwd', 'whoami', 'date', 'uname', 'ls', 'll', 'dir', 'cat', 'read',
  'tree', 'find', 'grep', 'wc', 'head', 'tail', 'echo', 'which', 'type',
  'status', 'version',
]);

/** Commands Deku approves for the virtual sandbox (filesystem writes, tooling). */
const SANDBOXED_COMMANDS = new Set([
  'cd', 'mkdir', 'touch', 'rm', 'rmdir', 'mv', 'cp', 'write', 'append', 'chmod',
  'npm', 'yarn', 'pnpm', 'bun', 'node', 'deno', 'python', 'python3', 'pip', 'pip3',
  'git', 'cargo', 'rustc', 'make', 'cmake', 'gcc', 'g++', 'clang', 'java', 'javac',
  'go', 'ruby', 'perl', 'php', 'dotnet', 'docker', 'kubectl', 'curl', 'wget',
  'ping', 'ssh', 'scp', 'rsync', 'tar', 'zip', 'unzip', 'gzip', 'sort', 'uniq',
  'cut', 'awk', 'sed', 'tee', 'xargs', 'vim', 'nano', 'emacs', 'code', 'open',
  'xdg-open', 'start', 'run', 'exec', 'build', 'serve', 'dev', 'install',
  'update', 'upgrade', 'clean', 'publish', 'deploy', 'vite', 'webpack',
  'rollup', 'esbuild', 'tsc', 'jest', 'vitest', 'mocha', 'pytest', 'deku',
]);

/** Binaries Deku always declines — privilege escalation and disk/power tools. */
const DANGEROUS_BINS = new Set([
  'sudo', 'su', 'doas', 'mkfs', 'fdisk', 'diskpart', 'dd', 'shutdown',
  'reboot', 'poweroff', 'halt', 'init',
]);

/**
 * Dangerous *shapes* checked against the whole command line. These catch
 * destructive argument patterns regardless of position.
 */
const DANGEROUS_SHAPES: { pattern: RegExp; reason: string }[] = [
  { pattern: /--no-preserve-root/i, reason: 'no command may bypass the sandbox root protection' },
  { pattern: /\bof=\/dev\//i, reason: 'raw device writes are never allowed' },
  { pattern: />\s*\/dev\/[sv]d[a-z]\b/i, reason: 'writing to block devices is never allowed' },
  { pattern: /:\(\)\s*\{.*\}\s*;?\s*:/, reason: 'fork bombs are never allowed' },
  { pattern: /\|\s*(?:sudo\s+)?(?:bash|zsh|ksh|dash|sh)\s*$/i, reason: 'piping remote content into a shell is never allowed' },
  { pattern: /\brm\s+(?:-\w+\s+)*\/(?:\s|\*|$)/i, reason: 'deleting the filesystem root is never allowed' },
  { pattern: /\bchmod\s+(?:-\w+\s+)*777\s+\//i, reason: 'world-writable root permissions are never allowed' },
  { pattern: /\bkill\s+-9\s+1\b/, reason: 'killing init is never allowed' },
];

/** Tokenize a command line, honoring single and double quotes. */
export function tokenize(input: string): string[] {
  const tokens: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input)) !== null) {
    tokens.push(m[1] ?? m[2] ?? m[3]);
  }
  return tokens;
}

function normalize(absPath: string): string {
  const parts = absPath.split('/').filter(Boolean);
  const out: string[] = [];
  for (const p of parts) {
    if (p === '.') continue;
    if (p === '..') { out.pop(); continue; } // clamp at root — cannot escape
    out.push(p);
  }
  return '/' + out.join('/');
}

export function resolvePath(target: string, cwd: string): string {
  if (!target || target === '~') return normalize('/home/deku');
  if (target.startsWith('~/')) return normalize('/home/deku/' + target.slice(2));
  return target.startsWith('/') ? normalize(target) : normalize(cwd === '/' ? '/' + target : cwd + '/' + target);
}

const SEED_FILES: Record<string, SandboxEntry> = {
  '/home/deku': { type: 'dir' },
  '/home/deku/README.txt': {
    type: 'file',
    content:
      "Welcome to Deku's Computer.\n" +
      'This is a virtual sandbox: every command runs inside the browser,\n' +
      'fully isolated from your device, files, and real servers.\n' +
      'Only Deku (the AI agent) executes commands here — type `help` to begin.\n',
  },
  '/home/deku/workspace': { type: 'dir' },
  '/home/deku/workspace/notes.txt': {
    type: 'file',
    content: 'Deku sandbox notes\n- keep experiments inside /home/deku/workspace\n',
  },
  '/home/deku/.deku': { type: 'dir' },
  '/home/deku/.deku/config.json': {
    type: 'file',
    content: '{"owner":"deku","sandbox":"virtual","version":"1.0"}\n',
  },
};

/**
 * Deku's policy engine: decides whether a user-proposed command will be
 * executed in the sandbox. Only the returned `approved` decisions are ever
 * passed to `DekuSandbox.execute` by the terminal UI.
 */
export function reviewProposal(raw: string): ProposalDecision {
  const cmd = (raw || '').trim();
  if (!cmd) {
    return { approved: false, verdict: 'declined', reason: 'Empty command — nothing to review.' };
  }

  for (const { pattern, reason } of DANGEROUS_SHAPES) {
    if (pattern.test(cmd)) {
      return { approved: false, verdict: 'declined', reason: `Deku declined — ${reason}.` };
    }
  }

  const tokens = tokenize(cmd);
  const bin = (tokens[0] || '').toLowerCase();

  if (DANGEROUS_BINS.has(bin)) {
    return {
      approved: false,
      verdict: 'declined',
      reason: `Deku declined — \`${bin}\` is a privilege/disk/power tool and is never allowed inside the sandbox.`,
    };
  }

  if (SAFE_READ_ONLY.has(bin)) {
    return { approved: true, verdict: 'safe', reason: 'Deku approved — safe, read-only command; executing now.' };
  }

  if (SANDBOXED_COMMANDS.has(bin)) {
    return { approved: true, verdict: 'sandboxed', reason: 'Deku approved — running inside the virtual sandbox.' };
  }

  return {
    approved: false,
    verdict: 'declined',
    reason: `Deku declined — \`${bin}\` is not available in the sandbox. Type \`help\` to see what Deku can run.`,
  };
}

export class DekuSandbox {
  private fs = new Map<string, SandboxEntry>();
  cwd = '/home/deku';

  constructor() {
    this.reset();
  }

  reset(): void {
    this.fs = new Map(Object.entries(SEED_FILES).map(([k, v]) => [k, { ...v }]));
    this.cwd = '/home/deku';
  }

  get entryCount(): number {
    return this.fs.size;
  }

  private isDir(path: string): boolean {
    return this.fs.get(path)?.type === 'dir';
  }

  private childrenOf(dir: string): string[] {
    const prefix = dir === '/' ? '/' : dir + '/';
    return [...this.fs.keys()].filter(
      (p) => p !== dir && p.startsWith(prefix) && !p.slice(prefix.length).includes('/')
    );
  }

  private writeEntry(path: string, entry: SandboxEntry): void {
    this.fs.set(path, entry);
  }

  /** Execute an *already-approved* command inside the virtual sandbox. */
  execute(raw: string, ctx?: SandboxStatusContext): SandboxExecResult {
    const cmd = (raw || '').trim();
    const tokens = tokenize(cmd);
    const bin = (tokens[0] || '').toLowerCase();
    const args = tokens.slice(1);

    switch (bin) {
      case 'help': return this.cmdHelp();
      case 'pwd': return { ok: true, lines: [this.cwd] };
      case 'whoami': return { ok: true, lines: ['deku — sole executor of this sandbox (virtual agent)'] };
      case 'date': return { ok: true, lines: [new Date().toString()] };
      case 'uname': return { ok: true, lines: ['DekuOS 1.0 (virtual sandbox) x86_64 in-browser'] };
      case 'version': return { ok: true, lines: ['Deku Computer 1.0 — virtual sandbox engine'] };
      case 'ls': case 'll': case 'dir': return this.cmdLs(args);
      case 'cd': return this.cmdCd(args);
      case 'cat': case 'read': return this.cmdCat(args);
      case 'tree': return this.cmdTree(args);
      case 'find': return this.cmdFind(args);
      case 'grep': return this.cmdGrep(args);
      case 'wc': return this.cmdWc(args);
      case 'head': case 'tail': return this.cmdHeadTail(bin, args);
      case 'echo': return this.cmdEcho(args);
      case 'mkdir': return this.cmdMkdir(args);
      case 'touch': return this.cmdTouch(args);
      case 'rm': case 'rmdir': return this.cmdRm(bin, args);
      case 'write': return this.cmdWrite(args, true);
      case 'append': return this.cmdWrite(args, false);
      case 'mv': case 'cp': return this.simulate(bin, args);
      case 'deku': return this.cmdDeku(args, ctx);
      default:
        if (SANDBOXED_COMMANDS.has(bin)) return this.simulate(bin, args);
        return { ok: false, lines: [`deku-sandbox: ${bin || '(empty)'}: command not found`] };
    }
  }

  // ── Built-in interpreters ────────────────────────────────────────────────

  private cmdHelp(): SandboxExecResult {
    return {
      ok: true,
      lines: [
        'Deku Computer — commands Deku can run in the sandbox',
        '  Propose anything: Deku reviews it and decides whether to execute.',
        '  Read-only : ls · cd · cat · tree · find · grep · wc · head · tail',
        '              pwd · whoami · date · uname · echo · which · type',
        '  Sandbox FS: mkdir · touch · rm · write · read · append · chmod',
        '  Simulated : npm · node · python · git · pip · curl · docker · …',
        '              (output is labeled [simulated] — nothing real runs)',
        '  Deku tools: deku info · deku status · deku reset',
        '  Session   : help · clear · history · exit',
        '  Safety    : destructive or unknown commands are always declined.',
      ],
    };
  }

  private cmdLs(args: string[]): SandboxExecResult {
    const showAll = args.some((a) => /^-\w*a/.test(a) || a === '-la' || a === '-al');
    const target = args.find((a) => !a.startsWith('-'));
    const dir = target ? resolvePath(target, this.cwd) : this.cwd;
    if (!this.fs.has(dir)) return { ok: false, lines: [`ls: ${target}: No such file or directory`] };
    if (this.fs.get(dir)!.type === 'file') return { ok: true, lines: [dir.split('/').pop() || dir] };
    let entries = this.childrenOf(dir);
    if (!showAll) entries = entries.filter((p) => !p.split('/').pop()!.startsWith('.'));
    entries.sort((a, b) => {
      const ad = this.isDir(a) ? 0 : 1;
      const bd = this.isDir(b) ? 0 : 1;
      if (ad !== bd) return ad - bd;
      return a.split('/').pop()!.localeCompare(b.split('/').pop()!);
    });
    if (entries.length === 0) return { ok: true, lines: [] };
    return {
      ok: true,
      lines: entries.map((p) => {
        const name = p.split('/').pop()!;
        return this.isDir(p) ? `${name}/` : name;
      }),
    };
  }

  private cmdCd(args: string[]): SandboxExecResult {
    const target = args[0];
    if (!target) { this.cwd = '/home/deku'; return { ok: true, lines: [] }; }
    const dir = resolvePath(target, this.cwd);
    if (!this.fs.has(dir)) return { ok: false, lines: [`cd: ${target}: No such file or directory`] };
    if (this.fs.get(dir)!.type !== 'dir') return { ok: false, lines: [`cd: ${target}: Not a directory`] };
    this.cwd = dir;
    return { ok: true, lines: [] };
  }

  private cmdCat(args: string[]): SandboxExecResult {
    const target = args.find((a) => !a.startsWith('-'));
    if (!target) return { ok: false, lines: ['cat: missing file operand'] };
    const path = resolvePath(target, this.cwd);
    const entry = this.fs.get(path);
    if (!entry) return { ok: false, lines: [`cat: ${target}: No such file or directory`] };
    if (entry.type === 'dir') return { ok: false, lines: [`cat: ${target}: Is a directory`] };
    return { ok: true, lines: (entry.content ?? '').replace(/\n$/, '').split('\n') };
  }

  private cmdTree(args: string[]): SandboxExecResult {
    const target = args.find((a) => !a.startsWith('-'));
    const root = target ? resolvePath(target, this.cwd) : this.cwd;
    if (!this.fs.has(root)) return { ok: false, lines: [`tree: ${target}: No such file or directory`] };
    const lines: string[] = [root === this.cwd ? '.' : root];
    const walk = (dir: string, prefix: string) => {
      const children = this.childrenOf(dir).sort((a, b) => {
        const ad = this.isDir(a) ? 0 : 1;
        const bd = this.isDir(b) ? 0 : 1;
        if (ad !== bd) return ad - bd;
        return a.localeCompare(b);
      });
      children.forEach((child, i) => {
        const last = i === children.length - 1;
        const name = child.split('/').pop()!;
        lines.push(`${prefix}${last ? '└── ' : '├── '}${name}${this.isDir(child) ? '/' : ''}`);
        if (this.isDir(child)) walk(child, prefix + (last ? '    ' : '│   '));
      });
    };
    if (this.isDir(root)) walk(root, '');
    return { ok: true, lines };
  }

  private walkFiles(start: string): string[] {
    if (!this.fs.has(start)) return [];
    if (this.fs.get(start)!.type === 'file') return [start];
    const out: string[] = [];
    const stack = [start];
    while (stack.length) {
      const dir = stack.pop()!;
      for (const child of this.childrenOf(dir)) {
        out.push(child);
        if (this.isDir(child)) stack.push(child);
      }
    }
    return out;
  }

  private cmdFind(args: string[]): SandboxExecResult {
    const term = args.find((a) => !a.startsWith('-'));
    if (!term) return { ok: false, lines: ['find: missing search term'] };
    const matches = this.walkFiles(this.cwd)
      .filter((p) => p.split('/').pop()!.toLowerCase().includes(term.toLowerCase()));
    if (matches.length === 0) return { ok: true, lines: [] };
    return { ok: true, lines: matches };
  }

  private cmdGrep(args: string[]): SandboxExecResult {
    const term = args.find((a) => !a.startsWith('-'));
    if (!term) return { ok: false, lines: ['grep: missing pattern'] };
    const out: string[] = [];
    for (const file of this.walkFiles(this.cwd)) {
      const entry = this.fs.get(file)!;
      if (entry.type !== 'file') continue;
      (entry.content ?? '').split('\n').forEach((line, i) => {
        if (line.toLowerCase().includes(term.toLowerCase()) && out.length < 50) {
          out.push(`${file}:${i + 1}:${line}`);
        }
      });
    }
    if (out.length === 0) return { ok: true, lines: [] };
    return { ok: true, lines: out };
  }

  private cmdWc(args: string[]): SandboxExecResult {
    const target = args.find((a) => !a.startsWith('-'));
    if (!target) return { ok: false, lines: ['wc: missing file operand'] };
    const path = resolvePath(target, this.cwd);
    const entry = this.fs.get(path);
    if (!entry || entry.type !== 'file') return { ok: false, lines: [`wc: ${target}: No such file`] };
    const content = entry.content ?? '';
    const lines = content ? content.replace(/\n$/, '').split('\n').length : 0;
    const words = content.split(/\s+/).filter(Boolean).length;
    return { ok: true, lines: [`${lines} ${words} ${content.length} ${target}`] };
  }

  private cmdHeadTail(bin: 'head' | 'tail', args: string[]): SandboxExecResult {
    const target = args.find((a) => !a.startsWith('-'));
    if (!target) return { ok: false, lines: [`${bin}: missing file operand`] };
    const path = resolvePath(target, this.cwd);
    const entry = this.fs.get(path);
    if (!entry || entry.type !== 'file') return { ok: false, lines: [`${bin}: ${target}: No such file`] };
    const all = (entry.content ?? '').replace(/\n$/, '').split('\n');
    const slice = bin === 'head' ? all.slice(0, 10) : all.slice(-10);
    return { ok: true, lines: slice };
  }

  private cmdEcho(args: string[]): SandboxExecResult {
    // Handle simple output redirection: echo <words> (> | >>) <file>
    const redirectIdx = args.findIndex((a) => a === '>' || a === '>>');
    if (redirectIdx === -1) {
      return { ok: true, lines: [args.join(' ')] };
    }
    const file = args[redirectIdx + 1];
    if (!file) return { ok: false, lines: ['echo: missing file after redirect'] };
    const words = args.slice(0, redirectIdx).join(' ');
    const path = resolvePath(file, this.cwd);
    const append = args[redirectIdx] === '>>';
    const existing = append ? (this.fs.get(path)?.content ?? '') : '';
    this.writeEntry(path, { type: 'file', content: existing + words + '\n' });
    return { ok: true, lines: [] };
  }

  private cmdMkdir(args: string[]): SandboxExecResult {
    const recursive = args.some((a) => a === '-p' || a === '--parents');
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) return { ok: false, lines: ['mkdir: missing operand'] };
    const lines: string[] = [];
    for (const t of targets) {
      const path = resolvePath(t, this.cwd);
      if (this.fs.has(path) && this.isDir(path)) continue;
      if (this.fs.has(path)) return { ok: false, lines: [`mkdir: ${t}: File exists`] };
      if (!recursive) {
        const parent = path.slice(0, path.lastIndexOf('/')) || '/';
        if (!this.fs.has(parent)) return { ok: false, lines: [`mkdir: ${t}: No such parent directory (use -p)`] };
      }
      // Create parents when -p, otherwise just this dir (parent verified above)
      const parts = path.split('/').filter(Boolean);
      let acc = '';
      for (const part of parts) {
        acc += '/' + part;
        if (!this.fs.has(acc)) this.writeEntry(acc, { type: 'dir' });
      }
      lines.push(`created ${t}`);
    }
    return { ok: true, lines };
  }

  private cmdTouch(args: string[]): SandboxExecResult {
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) return { ok: false, lines: ['touch: missing operand'] };
    for (const t of targets) {
      const path = resolvePath(t, this.cwd);
      if (!this.fs.has(path)) this.writeEntry(path, { type: 'file', content: '' });
    }
    return { ok: true, lines: [] };
  }

  private cmdRm(bin: 'rm' | 'rmdir', args: string[]): SandboxExecResult {
    const recursive = args.some((a) => /^-\w*r/i.test(a) || a === '--recursive');
    const targets = args.filter((a) => !a.startsWith('-'));
    if (targets.length === 0) return { ok: false, lines: [`${bin}: missing operand`] };
    for (const t of targets) {
      const path = resolvePath(t, this.cwd);
      if (path === '/') return { ok: false, lines: [`rm: ${t}: refusing to delete the sandbox root`] };
      if (!this.fs.has(path)) return { ok: false, lines: [`rm: ${t}: No such file or directory`] };
      if (this.isDir(path)) {
        const children = this.childrenOf(path);
        if (children.length > 0 && !recursive) {
          return { ok: false, lines: [`rm: ${t}: is a non-empty directory (use -r)`] };
        }
        for (const p of this.walkFiles(path)) this.fs.delete(p);
        this.fs.delete(path);
      } else {
        this.fs.delete(path);
      }
    }
    return { ok: true, lines: [] };
  }

  private cmdWrite(args: string[], overwrite: boolean): SandboxExecResult {
    const [target, ...rest] = args;
    if (!target) return { ok: false, lines: [`${overwrite ? 'write' : 'append'}: missing file operand`] };
    const path = resolvePath(target, this.cwd);
    const existing = this.fs.get(path);
    if (existing && existing.type === 'dir') return { ok: false, lines: [`${overwrite ? 'write' : 'append'}: ${target}: Is a directory`] };
    const text = rest.join(' ');
    const content = !overwrite && existing ? (existing.content ?? '') + text + '\n' : text + '\n';
    this.writeEntry(path, { type: 'file', content });
    return { ok: true, lines: [] };
  }

  private cmdDeku(args: string[], ctx?: SandboxStatusContext): SandboxExecResult {
    const sub = (args[0] || 'help').toLowerCase();
    switch (sub) {
      case 'info':
        return {
          ok: true,
          lines: [
            'Deku Computer 1.0 — virtual sandbox',
            `  owner     : deku (AI agent, sole executor)`,
            `  filesystem: ${this.entryCount} entries, cwd ${this.cwd}`,
            '  isolation : fully in-browser — no real FS, network, or processes',
          ],
        };
      case 'status': {
        const status = ctx?.taskStatus ?? 'idle';
        const lines = [`task status: ${status}`];
        if (ctx?.stepsTotal) {
          lines.push(
            `  steps: ${ctx.stepsCompleted ?? 0}/${ctx.stepsTotal} completed` +
            (ctx.stepsRunning ? `, ${ctx.stepsRunning} running` : '') +
            (ctx.stepsFailed ? `, ${ctx.stepsFailed} failed` : '')
          );
        }
        lines.push(`  sandbox: ${this.entryCount} entries, cwd ${this.cwd}`);
        return { ok: true, lines };
      }
      case 'reset':
        this.reset();
        return { ok: true, lines: ['Sandbox filesystem reset to factory seed.'] };
      default:
        return { ok: false, lines: [`deku: unknown subcommand '${sub}' — try: deku info · deku status · deku reset`] };
    }
  }

  /**
   * Approved-but-not-interpreted tooling (npm, git, python, …). The output is
   * explicitly labeled `[simulated]` so a fake success can never be mistaken
   * for real execution.
   */
  private simulate(bin: string, args: string[]): SandboxExecResult {
    const argStr = args.length ? ' ' + args.join(' ') : '';
    return {
      ok: true,
      lines: [
        `[simulated] ${bin}${argStr} → completed (exit 0)`,
        `[simulated] virtual sandbox only — no real packages, network, or processes were touched`,
      ],
    };
  }
}