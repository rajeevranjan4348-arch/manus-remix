# Apply stuck-typing fix

**Do not merge branch `fix/stuck-typing-and-loading-desync` as-is.**  
`Topbar.tsx` on that branch was corrupted during an automated push experiment.

## Safe apply from `main`

```bash
git fetch origin
git checkout main
git pull origin main
git checkout -b fix/stuck-typing-from-patch

# Get the patch from the broken branch (or copy from this path after fetching it)
git checkout origin/fix/stuck-typing-and-loading-desync -- docs/patches/stuck-typing-fix.patch

git apply docs/patches/stuck-typing-fix.patch
git add src/hooks/useAgentTask.ts src/components/layout/Topbar.tsx src/components/agent/ChatView.tsx
git commit -m "fix: clear stuck typing on isLoading desync and mobile Topbar chip"
git push -u origin fix/stuck-typing-from-patch
```

Then open a PR from `fix/stuck-typing-from-patch` into `main`.

## What the patch fixes

1. **useAgentTask** – when SDK `isLoading` stays true after terminal `taskStatus`, force-stop stream and clear generating UI.
2. **Topbar** – `manus_agent_generating: false` clears robot busy state; typing chip truncates on narrow screens.
3. **ChatView** – terminal status / successful assistant message wins over stuck `isLoading` for typing indicator.
