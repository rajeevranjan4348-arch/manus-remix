import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SRC = resolve(__dirname, '../src');

/** Canonical icon steps - every icon size in the product must land on one. */
const CANONICAL_SIZES = [12, 14, 16, 18, 20, 22, 24, 28, 32, 40, 48];

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(tsx|ts)$/.test(entry)) out.push(full);
  }
  return out;
}

describe('Deku AI icon system', () => {
  const indexCss = readFileSync(resolve(SRC, 'index.css'), 'utf-8');
  const tailwindConfig = readFileSync(resolve(__dirname, '../tailwind.config.cjs'), 'utf-8');
  const motionCss = readFileSync(resolve(SRC, 'manus-motion.css'), 'utf-8');

  it('defines one canonical token per icon step', () => {
    const expected = ['0.75rem','0.875rem','1rem','1.125rem','1.25rem','1.375rem','1.5rem','1.75rem','2rem','2.5rem','3rem'];
    const found = new Set<string>();
    const re = /--icon-size-[a-z0-9-]+:\s*([0-9.]+rem);/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(indexCss)) !== null) found.add(m[1]);
    for (const rem of expected) {
      expect(Array.from(found), 'missing icon size token for ' + rem).toContain(rem);
    }
  });

  it('maps every canonical size onto its token through the lucide width attribute', () => {
    for (const size of CANONICAL_SIZES) {
      expect(indexCss, 'no width=' + size + ' mapping').toContain(':where(svg.lucide[width="' + size + '"])');
    }
  });

  it('keeps every icon rule at zero specificity so utility classes always win', () => {
    expect(indexCss).not.toMatch(/^\s*svg\.lucide\s*\{/m);
    expect(indexCss).not.toMatch(/^\s*svg\.lucide,\s*$/m);
    expect(indexCss).toContain(':where(svg.lucide)');
    expect(indexCss).toContain(':where(button svg.lucide)');
  });

  it('gives every control the same glyph size', () => {
    expect(indexCss).toContain(':where(button svg.lucide)');
    expect(indexCss).toContain('--icon-size: var(--icon-size-sm);');
  });

  it('does not clamp every icon to a single pixel size', () => {
    expect(indexCss).not.toMatch(/svg\.lucide\s*\{\s*max-width:\s*1\.25rem/);
  });

  it('exposes the scale to Tailwind as size-icon-* utilities', () => {
    for (const step of ['micro','xs','sm','md','lg','xl','2xl','3xl','4xl','5xl','6xl']) {
      expect(tailwindConfig).toContain('"icon-' + step + '"');
    }
  });

  it('provides icon motion that respects prefers-reduced-motion', () => {
    expect(motionCss).toContain('.manus-icon-pop');
    expect(motionCss).toContain('.manus-icon-work');
    expect(motionCss).toContain('.manus-icon-swap-in');
    expect(motionCss).toContain('.manus-icon-reveal');
    expect(motionCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(indexCss).toContain('--icon-motion-fast: 160ms;');
    expect(indexCss).toContain('--icon-motion-standard: 220ms;');
  });

  it('only uses canonical icon sizes across the application source', () => {
    const offenders: string[] = [];
    const importPattern = /import\s*\{([^}]*)\}\s*from\s*['"](?:lucide-react|pulsoicon-react|@\/lib\/pulsoiconSafe)['"]/gs;
    const sizePattern = /\bsize=\{(\d+)\}/;

    for (const file of walk(SRC)) {
      const source = readFileSync(file, 'utf-8');
      const iconNames = new Set<string>();
      let im: RegExpExecArray | null;
      while ((im = importPattern.exec(source)) !== null) {
        for (const raw of im[1].split(',')) {
          const trimmed = raw.trim();
          if (!trimmed) continue;
          const alias = trimmed.split(' as ').pop()!.trim();
          if (/^[A-Z]/.test(alias)) iconNames.add(alias);
        }
      }
      if (iconNames.size === 0) continue;

      for (const name of iconNames) {
        let from = 0;
        for (;;) {
          const at = source.indexOf('<' + name, from);
          if (at === -1) break;
          const after = source.charAt(at + name.length + 1);
          if (after !== ' ' && after !== '\n' && after !== '\t' && after !== '\r' && after !== '>') {
            from = at + name.length;
            continue;
          }
          const close = source.indexOf('>', at);
          if (close === -1) break;
          const sm = sizePattern.exec(source.slice(at, close));
          if (sm) {
            const value = Number(sm[1]);
            if (!CANONICAL_SIZES.includes(value)) {
              const line = source.slice(0, at).split('\n').length;
              offenders.push(file.replace(SRC + '/', '') + ':' + line + ' -> ' + name + ' size={' + value + '}');
            }
          }
          from = close;
        }
      }
    }
    expect(offenders, 'non-canonical icon sizes found:\n' + offenders.join('\n')).toEqual([]);
  }, 60000);

  it('only uses canonical sizes for dynamically resolved icon components', () => {
    // Icons pulled out of a data array (`const Icon = option.icon`) are not
    // visible to an import-based scan, but they render the same way.
    const offenders: string[] = [];
    const tagPattern = /<([A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z][A-Za-z0-9]*)?)\b([^>]*?)\/?>/g;
    const sizePattern = /\bsize=\{(\d+)\}/;

    for (const file of walk(SRC)) {
      const source = readFileSync(file, 'utf-8');
      let m: RegExpExecArray | null;
      while ((m = tagPattern.exec(source)) !== null) {
        const name = m[1].split('.').pop() || '';
        if (!/icon/i.test(name)) continue;
        const sm = sizePattern.exec(m[2]);
        if (!sm) continue;
        const value = Number(sm[1]);
        if (!CANONICAL_SIZES.includes(value)) {
          const line = source.slice(0, m.index).split('\n').length;
          offenders.push(file.replace(SRC + '/', '') + ':' + line + ' -> ' + m[1] + ' size={' + value + '}');
        }
      }
    }
    expect(offenders, 'non-canonical dynamic icon sizes found:\n' + offenders.join('\n')).toEqual([]);
  }, 60000);
});
