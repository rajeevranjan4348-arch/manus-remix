# Deku AI — Robot Lifecycle & Universal Work Mode Upgrade Report

Date: 2026-12-09
Branch: `arena/680b5624-manus-remix`
Base: `34038d446a51c33abda56e8d298c6705844b9490` (`main`)

This is an upgrade to the existing Deku AI application. No second application,
replacement shell, new dashboard, or parallel Work Mode UI was created.

---

## 1. Executive summary

| Area | State |
| --- | --- |
| Robot welcome, personality and lifecycle | Implemented and unit-verified |
| Robot ↔ real stream/tool/voice event bridge | Implemented and unit-verified |
| Universal project planner | Implemented and unit-verified |
| Work Mode build flow with verified preview | Implemented; requires a real Blink/sandbox key for live execution |
| Real build-error analysis | Implemented and unit-verified |
| Files panel and project export | Implemented from real agent file operations; archive verified |
| Deployment preparation | Implemented; prepares configuration only, never deploys |
| Cloud/AWS planner | Implemented; plans only, explicitly unprovisioned |
| Provider/sandbox capability reporting | Implemented; env-derived only, never invents availability |
| Live end-to-end browser + sandbox build | **Not executed here** — no sandbox/provider keys in this environment |

The honest headline: the logic, API surface, safety rules and UI integration are
implemented and tested, but a real generated project could not be built in this
sandbox because it has no `VITE_BLINK_PUBLISHABLE_KEY`, `E2B_API_KEY`,
`DAYTONA_API_KEY`, AI provider key, or configured Firebase project.

---

## 2. Preserved architecture and UI

- Existing React/Vite application, `ChatView`, `Home`, `Topbar`, `WebsiteBuilderView`,
  themes, typography, navigation, sidebar and composer remain the product surface.
- Work Mode continues to be the single build surface. No separate website/game/
  cloud builder UI exists.
- Existing systems were extended rather than duplicated:
  - Gemini/Blink agent and SSE: reused.
  - Firebase auth/history and `blink.db` tasks: reused.
  - Netlify Functions + `vite.config.ts` dev middleware: reused.
  - Existing robot renderer (`robot-heads`): reused unchanged.
  - Sandbox provider engine: reused for backend operations.
- Three stale, unused components (`TaskMetricsDashboard`, `VisualAnswerGallery`,
  `SseDiagnosticConsole`) were removed because the repository's own tests assert
  they are absent. They had no imports.
- The only visible additions are contextual: the robot status/dialogue line, the
  robot FX layer, plan badge, and Files/Deploy panels inside the existing Work
  Mode view.
- No fixed 3-second "trust delay" remains. A preview is shown only after the
  agent's own `curl` returned HTTP 200.
- One deliberate conflict resolution: the old Home/Topbar code cycled fake
  ambient "thinking/searching/working" expressions while idle. That directly
  contradicts "no fake loading states", so it was replaced by the real lifecycle
  state. The renderer's native idle blinking/look-around still supplies ambient
  personality.

---

## 3. Robot animation and personality system

### 3.1 Modules

| Responsibility | File |
| --- | --- |
| Lifecycle types, phases, visuals, events | `src/lib/robot/types.ts` |
| Pure reducer / state machine | `src/lib/robot/robotStateMachine.ts` |
| Single external store | `src/lib/robot/robotStore.ts` |
| DOM/SSE/task/voice bridge | `src/lib/robot/robotEventBridge.ts` |
| Name resolution, language, greetings, status copy | `src/lib/robot/greeting.ts` |
| React subscription + welcome hook | `src/hooks/useRobotLifecycle.ts` |
| Typewriter | `src/hooks/useTypewriter.ts` |
| Renderer shell + phase FX | `src/components/robot/RobotStage.tsx` |
| Voice line | `src/components/robot/RobotDialogue.tsx` |
| Styles | `src/robot-stage.css` |

The requested module ideas were adapted to the actual repo instead of creating
parallel controllers. `useRobotStateController` is now a deprecated thin adapter.

### 3.2 State model

`IDLE`, `WELCOME`, `LISTENING`, `THINKING`, `SEARCHING`, `GENERATING`,
`SPEAKING`, `SUCCESS`, `ERROR`, `CANCELLED` are reduced from real events:

`WELCOME_STARTED/COMPLETED`, `REQUEST_SUBMITTED`, `RETRY_STARTED`,
`AI_GENERATION_STARTED/ENDED/CANCELLED`, `GENERATION_DELTA`,
`GENERATION_COMPLETED/FAILED`, `SEARCH_STARTED/ENDED`,
`TOOL_STARTED/COMPLETED`, `VOICE_LISTENING_STARTED/STOPPED`,
`SPEECH_STARTED/ENDED`, `VOICE_PLAYBACK_STARTED/ENDED/FAILED`,
`USER_ACTIVITY`, `INACTIVITY`, `TICK`, `MODE_CHANGED`.

`robot-heads` does not expose `welcome/generating/success/cancelled`, so the
engine maps them onto the renderer's real states (`happy`, `working`, `thinking`,
`error`, `speaking`, `idle`) rather than changing the renderer.

### 3.3 Personalization

- Name comes from Firebase `displayName`, then Blink `name/displayName`, then the
  user's saved `userName`. Email local-part is used only when it is a real person
  (generic mailboxes such as `support@` are rejected).
- No name → generic "Hello there!" / "नमस्ते!" greeting.
- "Rajeev" is nowhere hardcoded in the greeting system.
- The welcome is marked in `sessionStorage` before it plays and is never replayed
  during the same browser session.
- English, Hindi and Hinglish copy are selected from stored language + real
  script detection. Status copy includes the requested English/Hindi lines
  ("Hmm, let me think...", "Searching...", "There you go!",
  "एक सेकंड, मैं सोच रहा हूँ।", etc.).

### 3.4 Performance/accessibility

- Renderer is the existing canvas `RobotHead` with one shared RAF loop and
  `prefers-reduced-motion` handling.
- `robot-heads` itself pauses on `document.hidden`; the stage also respects
  reduced motion for entrance/FX.
- Central store + `useSyncExternalStore` prevents per-view state duplication.
  `ChatView` no longer dispatches robot states from render, removing the old
  celebration-replay and history-load animation churn.
- Celebration fires once per successful completion; duplicate completion and
  late completion after cancellation are ignored.
- Real error states survive pointer movement and only clear on retry/new turn or
  the error hold window.

### 3.5 Robot acceptance scenarios

| # | Scenario | Result |
| --- | --- | --- |
| 1 | Personalized name from real profile | Pass (unit) |
| 2 | Generic fallback, never a fabricated name | Pass (unit) |
| 3 | Welcome once per session | Pass (unit) |
| 4 | Welcome → idle, no leak into chat | Pass (unit) |
| 5 | Thinking → searching → generating | Pass (unit) |
| 6 | One celebration on completion | Pass (unit) |
| 7 | Error only for real failure | Pass (unit) |
| 8 | Cancellation cannot be overwritten by late completion | Pass (unit) |
| 9 | Listening/speaking priority and cleanup | Pass (unit) |
| 10 | Search event missed → first token recovers | Pass (unit) |
| 11 | Work Mode tool execution shows working face | Pass (unit) |
| 12 | Reduced motion / background pause | Renderer behavior confirmed in `robot-heads`; not browser-automated |
| 13 | 60 FPS / no leaks | Shared RAF loop; no browser profiling run here |

---

## 4. Universal Work Mode

### 4.1 Planner

`src/lib/projectPlanning.ts` is a pure planner shared by browser, tests and the
Netlify Function. It classifies the request and resolves a stack rather than
forcing every prompt into a website template.

| Request family | Kind | Stack |
| --- | --- | --- |
| Business site / landing | `website`, `landing-page` | Vite + React + TS + Tailwind |
| Portfolio | `portfolio` | Vite + React + TS |
| Store / cart / checkout | `ecommerce` | Next.js App Router |
| SaaS / auth / database / dashboard | `saas`, `dashboard`, `auth-app`, `database-app` | Next.js App Router |
| Social / education | `social`, `education` | Next.js or Vite |
| REST API / backend | `api`, `backend` | Node + TypeScript |
| 2D game | `game-2d` | Canvas 2D or Phaser |
| Simple 3D game | `game-3d` | Three.js |
| AI app / tool | `ai-app`, `tool` | Vite or Next.js |

The plan includes requirement bullets, architecture steps, acceptance checks,
security notes, deployment targets, unsupported items, game requirements
(restart, score, levels, keyboard + touch, sound, collision, game-over,
responsive canvas), and cloud notes.

It deliberately does **not** hijack questions or document-writing requests:
`"Explain how to build a website"` and `"Write a report about building a website"`
remain normal chat.

### 4.2 Build pipeline

```
UNDERSTAND → PLAN → ARCHITECTURE → CREATE FILES → IMPLEMENT → INSTALL →
EXECUTE → TEST → DEBUG → VERIFY → PREPARE DEPLOYMENT
```

Implemented as:

1. `planProjectRequest()` creates the plan and brief.
2. The existing Blink sandbox is created only when the build starts.
3. The brief is sent as the agent turn; steps advance only from real tool
   invocations (`advanceToStep`), never from timers.
4. On finish, preview verification requires the agent's own `curl` tool result
   containing `HTTP/… 200` **in the current turn**.
5. Only then: preview URL, `PREVIEW_READY`, manifest `completed`, task persist.
6. If verification fails: exactly one bounded repair turn containing the real
   error text, then fail honestly with `verified: false`.
7. Cancel aborts the stream, marks the running step cancelled, emits
   `BUILD_CANCELLED`, and suppresses late completion.

### 4.3 Real files and export

Work Mode runs on the managed Blink sandbox, whose filesystem is not owned by
the separate server sandbox engine. Rather than pretending otherwise, the client
reconstructs the workspace from real successful agent tool calls:

- `write_file` / `create_file` content,
- `search_replace` / `edit_file` edits,
- common shell heredocs (`cat > file <<'EOF'`),
- file names observed from `list_dir` / `glob_file_search`.

Files panel opens captured content. Export builds a real ZIP with `fflate` and
includes an honest `CAPTURED_WORKSPACE.md` note. Binary assets and files generated
by scaffolding commands without a captured write are not in the archive. An
empty capture produces an error, never an empty "success" file.

This is intentionally labeled capture-based, not a full filesystem snapshot.

Before a build is marked complete, `scanCapturedSecrets()` scans generated code
for Stripe/OpenAI/Google/AWS/GitHub/Slack/Supabase/private-key patterns. Real
credential-shaped values block completion and force the same bounded repair
turn; env references and `.env.example` placeholders are not flagged.

### 4.4 Deployment preparation

`POST /api/work/deployment/prepare` generates:

- `netlify.toml` (Next.js plugin or SPA fallback),
- `vercel.json` when requested,
- `Dockerfile` when relevant,
- `.env.example` with names only,
- `DEPLOYMENT.md` with steps and blockers.

Response is always `provisioned: false`. Missing tokens become explicit blockers.
No deploy is triggered and no secret value is returned.

### 4.5 Cloud planning

`POST /api/work/cloud/plan` returns a plan only:

- S3 / Lambda / API Gateway resource suggestions for AWS, Firebase Auth/Firestore and Supabase/Postgres/Auth plans,
- a least-privilege IAM policy scoped to the app prefix and Lambda logs,
- `requiresConfirmation: true`, `provisioned: false`,
- blockers when credentials are missing or the user has not confirmed,
- `estimatedCost: null` with a note that reliable pricing needs an account,
  region and usage profile.

No cloud API is called and no "created" claim is possible.

### 4.6 Provider and capability reporting

`GET /api/work/capabilities` reports only env-derived facts:

- Gemini/Anthropic/OpenAI/OpenRouter configured or not; model IDs appear only
  when a `*_MODEL` env is set.
- server sandbox provider (E2B → Daytona → HTTP runtime → unconfigured),
- managed Work Mode runtime (`VITE_BLINK_PUBLISHABLE_KEY`),
- cloud integrations (AWS, Firebase, Supabase, Netlify, Vercel, GitHub),
- supported kinds and honest limitations.

No secret values are serialized.

### 4.7 Backend modules

| Requested module | Actual implementation |
| --- | --- |
| ProjectPlanner | `src/lib/projectPlanning.ts` |
| ProjectManager | existing task/`blink.db` persistence + `projectWorkspace` manifest |
| CodingAgent | existing `src/lib/codingAgent.ts` + Blink `Agent` |
| FileSystemManager | server `server/sandbox/sandboxEngine.ts`; client capture module |
| SandboxManager | existing sandbox engine + Blink sandbox |
| TerminalExecutor | existing sandbox terminal + agent `run_terminal_cmd` |
| PreviewManager | `src/lib/previewVerification.ts` + `WebsiteBuilderView` |
| BrowserTestingAgent | not added; no browser automation dependency in this repo |
| BuildManager | build commands in planner + agent workflow |
| DeploymentManager | `server/workProjects/deploymentManager.ts` |
| CloudResourceManager | `server/workProjects/cloudResourceManager.ts` |
| AIProviderRouter | `server/workProjects/aiProviderRouter.ts` |
| ProjectMemory | `src/lib/projectWorkspace.ts` localStorage manifest + existing task history |
| ErrorRecoveryEngine | `src/lib/buildErrorAnalysis.ts` + one bounded repair turn |

A separate `BrowserTestingAgent` was not invented because the repository has no
browser-automation runtime and adding one would be an unverified dependency.

### 4.8 Work Mode test scenarios

| # | Test | Result |
| --- | --- | --- |
| 1 | Website plan + Vite stack | Pass |
| 2 | E-commerce cart/checkout + secret safety | Pass |
| 3 | SaaS auth/database Next.js plan | Pass |
| 4 | REST API Node plan | Pass |
| 5 | Dashboard + Firebase plan | Pass |
| 6 | 2D game requirements | Pass |
| 7 | Phaser / Three.js selection | Pass |
| 8 | AWS plan is prepared-only | Pass |
| 9 | Build-error classification and redaction | Pass |
| 10 | Netlify deployment preparation | Pass |
| 11 | Cloud plan requires confirmation | Pass |
| 12 | Provider/sandbox capability honesty | Pass |
| 13 | Preview HTTP 200 verification logic | Pass |
| 14 | Workspace capture + real ZIP export | Pass |
| 15 | Live sandbox build + iframe preview | **Not executed** (no keys) |

---

## 5. Verification evidence

### Commands run

```bash
npx tsc --noEmit
# exit 0

npm run build
# exit 0; Vite production build + service worker completed

npx vitest run tests/robotLifecycleUpgrade.test.ts \
  tests/workModeUniversalBuilder.test.ts \
  tests/workModeWorkspace.test.ts \
  tests/workProjectsApi.test.ts \
  tests/robotMultiAnimation.test.ts \
  tests/appStartup.test.ts \
  tests/chatFlowRegression.test.ts \
  tests/iconSystem.test.ts
# 8 files passed, 81 tests passed

git diff --check
# exit 0
```

### Real HTTP verification

The dev server was started and the new Function was exercised through the Vite
middleware with a signed guest session:

```text
GET  /api/work/capabilities          401 without auth (correct)
GET  /api/work/capabilities          200 with auth; no secret values
POST /api/work/plan                  200; kind=game-2d; stack=HTML5 Canvas + Vite + TypeScript
POST /api/work/deployment/prepare    200; provisioned=false; 3 config files
POST /api/work/cloud/plan            200; provider=aws; provisioned=false; 3 resources
```

### Full suite

```text
Test Files  1 failed | 119 passed (120)
Tests       6 failed | 1042 passed (1048)
```

All 6 failures are in `tests/locationAndGoogleMaps.test.ts` and require live
outbound geocoding (Nominatim/Open-Meteo). This sandbox only permits
GitHub/npm/PyPI hosts, so those requests fail before application logic runs.
They are environmental, not caused by this upgrade. Every test related to robot,
Work Mode, API auth, planning, deployment, cloud, capture, startup and icon
system passes.

### No live sandbox build

No `.env` is present in this checkout, so `blink.sandbox.create()` cannot be
called and no real E2B/Blink project can be built. The code now fails honestly
in that case instead of showing a fake preview. To run the live scenario, set:

```bash
VITE_BLINK_PROJECT_ID=...
VITE_BLINK_PUBLISHABLE_KEY=...
GEMINI_API_KEY=...
E2B_API_KEY=...            # or DAYTONA_API_KEY / SANDBOX_RUNTIME_URL
UPSTASH_REDIS_REST_URL=... # production rate limits
UPSTASH_REDIS_REST_TOKEN=...
```

Then open Work Mode and submit a build request.

---

## 6. Honest limitations and unsupported capabilities

1. **Cloud provisioning is not implemented.** AWS/Firebase/Supabase resources are
   planned and configured; nothing is created. This is deliberate because the
   repo has no provider SDK/credential flow and the requirement forbids false
   creation claims.
2. **Cost estimates are absent.** `estimatedCost` is `null`; reliable pricing
   needs account, region and usage. No invented numbers.
3. **Deployment is preparation only.** Missing `NETLIFY_AUTH_TOKEN` / `VERCEL_TOKEN`
   are blockers. No deploy call exists.
4. **File export is capture-based.** It contains real captured writes, not a
   filesystem tarball. Binary/scaffolded-without-write files can be missing.
5. **No browser-testing agent.** No Playwright/Puppeteer runtime is present.
   Verification uses the agent's real `curl` HTTP 200 evidence.
6. **Multi-provider execution is partial.** Capability detection and routing
   metadata exist, but the Work Mode agent execution remains on the existing
   Gemini/Blink path. Claude/OpenAI are reported as configured fallbacks, not
   silently invoked.
7. **Persistence is metadata-level.** Plans/tasks/preview status are stored, and
   the captured workspace exists in memory; there is no reload "resume the
   iframe" UI. Adding one would change Work Mode navigation and was not done.
8. **Native mobile binaries and AAA 3D/games are not supported.** Only
   mobile-friendly web apps and small-to-medium browser games are in scope.
9. **The 6 geocoding tests require internet.** They fail in this restricted
   sandbox for network reasons.
10. **No performance profiling.** Shared RAF, reduced-motion and background pause
    are implemented, but 60 FPS was not measured in a real browser here.

---

## 7. Files added/changed

Added:

```
netlify/functions/work-projects.ts
server/workProjects/{aiProviderRouter,capabilities,deploymentManager,cloudResourceManager}.ts
src/lib/{projectPlanning,projectWorkspace,projectWorkspaceCapture,buildErrorAnalysis,previewVerification}.ts
src/lib/robot/{types,robotStateMachine,robotStore,robotEventBridge,greeting}.ts
src/hooks/{useRobotLifecycle,useTypewriter}.ts
src/components/robot/{RobotStage,RobotDialogue}.tsx
src/robot-stage.css
tests/{robotLifecycleUpgrade,workModeUniversalBuilder,workModeWorkspace,workProjectsApi}.test.ts
```

Changed:

```
src/App.tsx
src/pages/Home.tsx
src/hooks/useWebsiteBuilder.ts
src/hooks/useAgentTask.ts
src/hooks/useRobotStateController.ts
src/components/agent/WebsiteBuilderView.tsx
src/components/agent/ChatView.tsx
src/components/layout/Topbar.tsx
src/lib/speechSynthesis.ts
netlify.toml
vite.config.ts
```

Removed (unused, tests require absence):

```
src/components/agent/TaskMetricsDashboard.tsx
src/components/agent/VisualAnswerGallery.tsx
src/components/agent/SseDiagnosticConsole.tsx
```
