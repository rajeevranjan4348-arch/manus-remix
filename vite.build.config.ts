import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Lightweight virtual module providing `virtual:pwa-register` during production builds
 * so `src/sw.ts` can be compiled and manifest-injected in a separate low-memory process
 * (`scripts/build-sw.mjs`) after Vite frees its Rollup module graph.
 */
function pwaRegisterVirtualPlugin(): Plugin {
  const virtualId = 'virtual:pwa-register';
  const resolvedVirtualId = '\0' + virtualId;
  return {
    name: 'pwa-register-virtual',
    resolveId(id) {
      if (id === virtualId) return resolvedVirtualId;
      return null;
    },
    load(id) {
      if (id !== resolvedVirtualId) return null;
      return `
export function registerSW(options = {}) {
  const {
    immediate = false,
    onRegistered,
    onRegisteredSW,
    onRegisterError,
  } = options;

  let registration;
  const doRegister = () => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        registration = reg;
        if (typeof onRegisteredSW === 'function') {
          onRegisteredSW('/sw.js', reg);
        } else if (typeof onRegistered === 'function') {
          onRegistered(reg);
        }
      })
      .catch((err) => {
        if (typeof onRegisterError === 'function') {
          onRegisterError(err);
        }
      });
  };

  if (immediate) {
    doRegister();
  } else if (typeof window !== 'undefined') {
    window.addEventListener('load', doRegister, { once: true });
  }

  return async function updateSW(reloadPage) {
    if (registration && typeof registration.update === 'function') {
      await registration.update();
    }
    if (reloadPage && typeof window !== 'undefined') {
      window.location.reload();
    }
  };
}
`;
    },
  };
}

/**
 * Rewrites named barrel imports from `lucide-react` and `@hugeicons/core-free-icons`
 * in app source files directly to their individual ESM icon modules during production builds.
 * This prevents Rollup from parsing massive multi-thousand-icon barrels (including
 * `@hugeicons/core-free-icons`'s 660 KB barrel) and cuts peak build RAM with zero UI changes.
 */
function iconBarrelDirectImportPlugin(): Plugin {
  interface BarrelConfig {
    pkgName: string;
    barrelRelPath: string;
    esmPrefix: string;
    stripExtension?: boolean;
  }

  const barrels: BarrelConfig[] = [
    {
      pkgName: 'lucide-react',
      barrelRelPath: 'node_modules/lucide-react/dist/esm/lucide-react.js',
      esmPrefix: 'lucide-react/dist/esm/',
    },
    {
      pkgName: '@hugeicons/core-free-icons',
      barrelRelPath: 'node_modules/@hugeicons/core-free-icons/dist/esm/index.js',
      esmPrefix: '@hugeicons/core-free-icons/',
      stripExtension: true,
    },
  ];

  const maps = new Map<string, Map<string, string>>();

  const getExportMap = (cfg: BarrelConfig): Map<string, string> => {
    const existing = maps.get(cfg.pkgName);
    if (existing) return existing;

    const exportMap = new Map<string, string>();
    maps.set(cfg.pkgName, exportMap);

    try {
      const barrelPath = path.resolve(__dirname, cfg.barrelRelPath);
      const content = fs.readFileSync(barrelPath, 'utf8');
      const exportRegex = /export\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]\s*;/g;
      let match: RegExpExecArray | null;
      while ((match = exportRegex.exec(content)) !== null) {
        const specifiers = match[1];
        let relTarget = match[2].replace(/^\.\//, '');
        if (cfg.stripExtension) {
          relTarget = relTarget.replace(/\.js$/, '');
        }
        const fullTarget = `${cfg.esmPrefix}${relTarget}`;
        for (const part of specifiers.split(',')) {
          const aliasMatch = part.trim().match(/^default\s+as\s+([A-Za-z0-9_$]+)$/);
          if (aliasMatch) {
            exportMap.set(aliasMatch[1], fullTarget);
          }
        }
      }
    } catch {
      // Fallback gracefully to normal barrel resolution if package layout changes
    }

    return exportMap;
  };

  return {
    name: 'icon-barrel-direct-import',
    enforce: 'pre',
    apply: 'build',
    transform(code, id) {
      if (id.includes('node_modules') || !/\.[cm]?[jt]sx?$/.test(id)) {
        return null;
      }

      let currentCode = code;
      let anyChanged = false;

      for (const cfg of barrels) {
        if (!currentCode.includes(cfg.pkgName)) continue;
        const exportMap = getExportMap(cfg);
        if (exportMap.size === 0) continue;

        const escapedPkg = cfg.pkgName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const importRegex = new RegExp(`import\\s*\\{([^}]+)\\}\\s*from\\s*['"]${escapedPkg}['"]\\s*;?`, 'g');

        currentCode = currentCode.replace(importRegex, (fullMatch, specBlock: string) => {
          const directLines: string[] = [];
          const remaining: string[] = [];

          for (const rawSpec of specBlock.split(',')) {
            const cleaned = rawSpec.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').trim();
            if (!cleaned) continue;
            if (/^type\s+/.test(cleaned)) {
              remaining.push(cleaned);
              continue;
            }
            const m = cleaned.match(/^([A-Za-z0-9_$]+)(?:\s+as\s+([A-Za-z0-9_$]+))?$/);
            if (m) {
              const importedName = m[1];
              const localName = m[2] || m[1];
              const target = exportMap.get(importedName);
              if (target) {
                directLines.push(`import ${localName} from '${target}';`);
                continue;
              }
            }
            remaining.push(cleaned);
          }

          if (directLines.length === 0) return fullMatch;
          anyChanged = true;
          if (remaining.length > 0) {
            directLines.push(`import { ${remaining.join(', ')} } from '${cfg.pkgName}';`);
          }
          return directLines.join('\n');
        });
      }

      return anyChanged ? { code: currentCode, map: null } : null;
    },
  };
}

const EXTERNAL_VENDOR_PATHS: Record<string, string> = {
  '@blinkdotnew/sdk': '/assets/vendor/blink/blink-sdk.mjs',
  gsap: '/assets/vendor/gsap/gsap.mjs',
  'shiki/core': '/assets/vendor/shiki/core.mjs',
  'shiki/engine/javascript': '/assets/vendor/shiki/engine-javascript.mjs',
  '@shikijs/transformers': '/assets/vendor/shiki/transformers.mjs',
  three: '/assets/vendor/three/three.mjs',
  'three/examples/jsm/controls/OrbitControls.js': '/assets/vendor/three/OrbitControls.mjs',
  'three/examples/jsm/environments/RoomEnvironment.js': '/assets/vendor/three/RoomEnvironment.mjs',
  'three/examples/jsm/lights/RectAreaLightUniformsLib.js': '/assets/vendor/three/RectAreaLightUniformsLib.mjs',
  d3: '/assets/vendor/d3/d3.mjs',
  'firebase/app': '/assets/vendor/firebase/app.mjs',
  'firebase/auth': '/assets/vendor/firebase/auth.mjs',
  'firebase/firestore': '/assets/vendor/firebase/firestore.mjs',
};

function resolveExternalVendorUrl(id: string): string | null {
  if (id in EXTERNAL_VENDOR_PATHS) {
    return EXTERNAL_VENDOR_PATHS[id];
  }
  const langMatch = id.match(/^@shikijs\/langs\/([a-z0-9_-]+)$/i);
  if (langMatch) {
    return `/assets/vendor/shiki-langs/${langMatch[1]}.mjs`;
  }
  const themeMatch = id.match(/^@shikijs\/themes\/([a-z0-9_-]+)$/i);
  if (themeMatch) {
    return `/assets/vendor/shiki-themes/${themeMatch[1]}.mjs`;
  }
  return null;
}

export default defineConfig({
  plugins: [
    pwaRegisterVirtualPlugin(),
    iconBarrelDirectImportPlugin(),
    react(),
  ],
  resolve: {
    alias: [
      { find: /^pulsoicon-react$/, replacement: path.resolve(__dirname, './src/lib/pulsoiconSafe.ts') },
      { find: '@', replacement: path.resolve(__dirname, './src') },
    ],
  },
  build: {
    target: 'esnext',
    cssCodeSplit: true,
    sourcemap: false,
    reportCompressedSize: false,
    minify: 'esbuild',
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      cache: false,
      maxParallelFileOps: 2,
      external(id) {
        return resolveExternalVendorUrl(id) !== null;
      },
      output: {
        paths(id) {
          return resolveExternalVendorUrl(id) ?? id;
        },
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('react-dom') || id.includes('react-router') || id.includes('/react/')) {
            return 'vendor-react';
          }
          if (id.includes('framer-motion') || id.includes('/motion/') || id.includes('motion-dom') || id.includes('motion-utils')) {
            return 'vendor-motion';
          }
          if (id.includes('@radix-ui')) {
            return 'vendor-radix';
          }
          if (id.includes('recharts') || id.includes('d3-')) {
            return 'vendor-charts';
          }
        },
      },
    },
  },
});
