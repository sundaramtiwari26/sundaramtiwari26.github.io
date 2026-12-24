# Sundaram Tiwari — Cinematic Live-Sync Portfolio

A **solid-color, GPU-composited, live-syncing developer portfolio** powered directly by the GitHub REST API and GitHub Pages.

## Key Features

- **Dual-Layer Live GitHub Sync (`js/github-live.js`)**:
  - Instant `0ms` first render from `data/github-snapshot.json`.
  - Automatic client-side live synchronization against `api.github.com` using **ETag conditional requests** (`304 Not Modified` preserves rate limits) + manual **SYNC LIVE** refresh + 5-minute background revalidation.
  - Automated **GitHub Actions workflow** (`.github/workflows/sync-and-deploy.yml`) that refreshes `data/github-snapshot.json` every 6 hours and deploys to GitHub Pages.
- **Solid-Color Swiss-Cinema Aesthetic (`css/styles.css`)**:
  - Pure flat solid architectural colors (`#0C0C0E`, `#141417`, `#F3F1EC`, `#E63926`, `#D99B26`) — zero gradients, zero `backdrop-filter` blur, zero heavy shadow passes.
- **GPU-Optimized 60FPS Engine (`js/cinema-engine.js`)**:
  - Compositor-only animations (`transform: translate3d`, `scale3d`, `opacity`).
  - `requestAnimationFrame`-gated passive scroll listener for the top cinema progress rail.
  - `contain: layout style paint` on cards & `content-visibility: auto` on below-the-fold chapters.
  - `IntersectionObserver` + `document.hidden` automatic animation pausing, plus a manual **GPU: 60FPS / REDUCED** toggle.
- **Interactive Repository Dossier Modal**:
  - Click any project or repository to inspect its live `README.md`, latest commits, and root file structure directly from GitHub.

## How Auto-Updates Work

Whenever you update anything on GitHub, this portfolio reflects it automatically:
1. **Create or update a repository** → Appears in **Complete GitHub Archive**, **Language Telemetry**, and **Transmission Log**.
2. **Add topic `featured` to any repo** → Automatically promotes it to the **Spotlight Productions** section.
3. **Add a Homepage URL to a repo** → Adds an **Open Live Demo** button in the Repository Dossier.
4. **Update your GitHub Bio, Avatar, or Location** → Updates the Hero frame live.
5. **Create `sundaramtiwari26/sundaramtiwari26` Profile README** → Automatically renders inside **ACT 01: Director's Statement**.
