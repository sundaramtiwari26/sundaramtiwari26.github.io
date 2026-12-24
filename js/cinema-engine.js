/**
 * Cinema Motion & Portfolio Orchestrator
 * - Zero layout-thrashing animations (transform & opacity only)
 * - rAF-gated scroll progress bar with passive listener
 * - IntersectionObserver reveal + off-screen ticker pausing
 * - Live GitHub synchronization on boot, manual refresh, and visibility interval
 */

import {
  LANGUAGE_COLORS,
  computeLanguageBreakdown,
  fetchRepoDossier,
  loadInitialSnapshot,
  syncLiveGitHub
} from './github-live.js';

const state = {
  snapshot: null,
  config: null,
  activeLangFilter: 'ALL',
  searchQuery: '',
  sortBy: 'updated',
  lastFocusedEl: null,
  syncTimerId: null
};

const els = {
  curtain: document.getElementById('cinema-curtain'),
  skipIntroBtn: document.getElementById('skip-intro-btn'),
  progressBar: document.getElementById('scroll-progress-bar'),
  ticker: document.getElementById('cinema-ticker'),
  syncNowBtn: document.getElementById('sync-now-btn'),
  footerSyncBtn: document.getElementById('footer-sync-btn'),
  syncIndicator: document.getElementById('sync-indicator'),
  syncBtnLabel: document.getElementById('sync-btn-label'),
  syncDiagnostics: document.getElementById('sync-diagnostics'),
  motionToggleBtn: document.getElementById('motion-toggle-btn'),
  mobileMenuBtn: document.getElementById('mobile-menu-btn'),
  mobileDrawer: document.getElementById('mobile-drawer'),
  toast: document.getElementById('toast'),

  // Hero
  heroName: document.getElementById('hero-name'),
  heroBio: document.getElementById('hero-bio'),
  heroLocation: document.getElementById('hero-location'),
  heroAvatar: document.getElementById('hero-avatar'),
  heroHandle: document.getElementById('hero-handle'),
  heroGithubLink: document.getElementById('hero-github-link'),
  heroLastUpdated: document.getElementById('hero-last-updated'),
  statRepos: document.getElementById('stat-repos'),
  statLanguages: document.getElementById('stat-languages'),
  statNetwork: document.getElementById('stat-network'),
  statSince: document.getElementById('stat-since'),

  // Act 01
  profileReadmeBlock: document.getElementById('profile-readme-block'),
  profileReadmeContent: document.getElementById('profile-readme-content'),
  educationList: document.getElementById('education-list'),
  achievementsList: document.getElementById('achievements-list'),

  // Act 02
  totalCodeBytes: document.getElementById('total-code-bytes'),
  languageBar: document.getElementById('language-bar'),
  languageLegend: document.getElementById('language-legend'),
  skillsGrid: document.getElementById('skills-grid'),

  // Act 03
  spotlightGrid: document.getElementById('spotlight-grid'),
  repoCountPill: document.getElementById('repo-count-pill'),
  repoSearchInput: document.getElementById('repo-search-input'),
  repoSortSelect: document.getElementById('repo-sort-select'),
  repoFilterBar: document.getElementById('repo-filter-bar'),
  reposGrid: document.getElementById('repos-grid'),

  // Act 04
  eventsStatus: document.getElementById('events-status'),
  eventsFeed: document.getElementById('events-feed'),
  repoTimeline: document.getElementById('repo-timeline'),

  // Act 05
  copyPhoneBtn: document.getElementById('copy-phone-btn'),
  contactPhoneText: document.getElementById('contact-phone-text'),
  footerYear: document.getElementById('footer-year'),

  // Modal
  modal: document.getElementById('repo-modal'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalCloseBtn: document.getElementById('modal-close-btn'),
  modalRepoMeta: document.getElementById('modal-repo-meta'),
  modalRepoTitle: document.getElementById('modal-repo-title'),
  modalRepoDesc: document.getElementById('modal-repo-desc'),
  modalStatsRow: document.getElementById('modal-stats-row'),
  modalGithubUrl: document.getElementById('modal-github-url'),
  modalHomepageUrl: document.getElementById('modal-homepage-url'),
  modalFilesList: document.getElementById('modal-files-list'),
  modalCommitsList: document.getElementById('modal-commits-list'),
  modalReadmeBody: document.getElementById('modal-readme-body')
};

/* ---------- Utilities ---------- */
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDateShort(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatRelative(isoOrMs) {
  const t = typeof isoOrMs === 'number' ? isoOrMs : new Date(isoOrMs).getTime();
  if (Number.isNaN(t)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

let toastTimeoutId = null;
function showToast(msg) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimeoutId);
  toastTimeoutId = setTimeout(() => {
    els.toast.hidden = true;
  }, 2800);
}

/* ---------- Opening Title Sequence (GPU-Only) ---------- */
function initCurtain() {
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (prefersReduced) {
    document.documentElement.setAttribute('data-motion', 'reduced');
    els.motionToggleBtn.textContent = 'GPU: REDUCED';
    els.motionToggleBtn.setAttribute('aria-pressed', 'true');
    els.curtain.classList.add('is-gone');
    return;
  }

  let closed = false;
  const dismissCurtain = () => {
    if (closed) return;
    closed = true;
    els.curtain.classList.add('is-exit');
    setTimeout(() => {
      els.curtain.classList.add('is-gone');
    }, 680);
  };

  setTimeout(dismissCurtain, 760);
  els.skipIntroBtn?.addEventListener('click', dismissCurtain);
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape' && !closed) dismissCurtain();
    },
    { once: true }
  );
}

/* ---------- GPU Scroll Progress & Intersection Observers ---------- */
function initMotionEngine() {
  let ticking = false;
  const updateProgress = () => {
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const progress = docHeight > 0 ? Math.min(1, Math.max(0, window.scrollY / docHeight)) : 0;
    els.progressBar.style.transform = `scaleX(${progress.toFixed(4)})`;
    ticking = false;
  };

  window.addEventListener(
    'scroll',
    () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(updateProgress);
      }
    },
    { passive: true }
  );
  updateProgress();

  // One-shot reveal observer
  const revealObserver = new IntersectionObserver(
    (entries, observer) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.08, rootMargin: '0px 0px -32px 0px' }
  );

  document.querySelectorAll('.reveal-item').forEach((node) => revealObserver.observe(node));

  // Pause cinema ticker whenever off-screen or tab hidden to save GPU cycles
  const tickerObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        els.ticker.classList.toggle('is-paused', !entry.isIntersecting || document.hidden);
      }
    },
    { threshold: 0 }
  );
  tickerObserver.observe(els.ticker);

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      els.ticker.classList.add('is-paused');
    } else {
      els.ticker.classList.remove('is-paused');
    }
  });

  // Motion toggle button
  els.motionToggleBtn?.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-motion');
    const next = current === 'full' ? 'reduced' : 'full';
    document.documentElement.setAttribute('data-motion', next);
    els.motionToggleBtn.textContent = next === 'full' ? 'GPU: 60FPS' : 'GPU: REDUCED';
    els.motionToggleBtn.setAttribute('aria-pressed', String(next === 'reduced'));
    showToast(next === 'full' ? 'GPU 60FPS MOTION ENABLED' : 'REDUCED MOTION MODE ACTIVE');
  });
}

/* ---------- Rendering Pipeline ---------- */
function renderAll() {
  const { snapshot, config } = state;
  if (!snapshot || !config) return;

  const user = snapshot.user || {};
  const repos = Array.isArray(snapshot.repos) ? snapshot.repos : [];
  const langsByRepo = snapshot.languages_by_repo || {};
  const events = Array.isArray(snapshot.events) ? snapshot.events : [];

  // Hero bindings
  const name = user.name ? toTitleCase(user.name) : config.displayName;
  els.heroName.textContent = name;
  els.heroBio.textContent = user.bio ? `${user.bio.trim()} — ${config.tagline}` : config.tagline;
  els.heroLocation.textContent = (user.location || config.locationDisplay || 'INDIA').toUpperCase();
  els.heroHandle.textContent = `@${user.login || config.username}`;
  els.heroGithubLink.href = user.html_url || config.contact.github;
  els.heroGithubLink.textContent = `@${user.login || config.username} on GitHub`;
  if (user.avatar_url) {
    els.heroAvatar.src = user.avatar_url;
  }
  els.heroLastUpdated.textContent = formatDateShort(user.updated_at || snapshot.generated_at);

  const langBreakdown = computeLanguageBreakdown(repos, langsByRepo);

  // Telemetry stats
  els.statRepos.textContent = String(user.public_repos ?? repos.length).padStart(2, '0');
  els.statLanguages.textContent = String(langBreakdown.length).padStart(2, '0');
  els.statNetwork.textContent = `${user.followers ?? 0} / ${user.following ?? 0}`;
  els.statSince.textContent = user.created_at ? String(new Date(user.created_at).getFullYear()) : '2025';

  // Profile README if present
  if (snapshot.profile_readme && snapshot.profile_readme.trim().length > 0) {
    els.profileReadmeBlock.hidden = false;
    els.profileReadmeContent.textContent = snapshot.profile_readme.replace(/[#*`>]/g, '').trim().slice(0, 600);
  } else {
    els.profileReadmeBlock.hidden = true;
  }

  // Education & Achievements
  els.educationList.innerHTML = (config.education || [])
    .map(
      (ed) => `
      <div class="edu-item">
        <h4>${escapeHtml(ed.degree)}</h4>
        <p class="edu-meta"><strong>Status:</strong> ${escapeHtml(ed.status)} · ${escapeHtml(ed.exams)}</p>
        <p class="edu-meta">${escapeHtml(ed.focus)}</p>
      </div>
    `
    )
    .join('');

  els.achievementsList.innerHTML = (config.achievements || [])
    .map(
      (item) => `
      <li>
        <div class="milestone-top">
          <span>${escapeHtml(item.title)}</span>
          <span class="milestone-year">${escapeHtml(item.year)}</span>
        </div>
        <p class="milestone-desc">${escapeHtml(item.detail)}</p>
      </li>
    `
    )
    .join('');

  // Language Bar & Legend
  const totalBytes = langBreakdown.reduce((acc, item) => acc + item.bytes, 0);
  els.totalCodeBytes.textContent = `${formatBytes(totalBytes)} INDEXED ACROSS ${repos.length} REPOS`;
  els.languageBar.innerHTML = langBreakdown
    .map(
      (l) =>
        `<div class="lang-segment" style="width:${Math.max(l.percent, 2)}%;background-color:${l.color};" title="${escapeHtml(l.name)}: ${l.percent}%"></div>`
    )
    .join('');

  els.languageLegend.innerHTML = langBreakdown
    .map(
      (l) => `
      <span class="legend-item">
        <span class="legend-swatch" style="background-color:${l.color};"></span>
        <span>${escapeHtml(l.name)}</span>
        <span class="legend-pct">${l.percent}%</span>
      </span>
    `
    )
    .join('');

  // Core Skills Grid
  els.skillsGrid.innerHTML = (config.coreSkills || [])
    .map(
      (group, idx) => `
      <article class="skill-block">
        <div class="skill-index">0${idx + 1} // STACK</div>
        <h3>${escapeHtml(group.category)}</h3>
        <ul class="skill-items">
          ${group.items.map((item) => `<li class="skill-chip">${escapeHtml(item)}</li>`).join('')}
        </ul>
      </article>
    `
    )
    .join('');

  // Spotlight Productions (Dynamic merge: config overrides + live GitHub metadata, plus any repo tagged "featured")
  const spotlightNames = new Set(Object.keys(config.spotlightOverrides || {}));
  for (const r of repos) {
    if (Array.isArray(r.topics) && r.topics.includes('featured')) {
      spotlightNames.add(r.name);
    }
  }

  const spotlightRepos = [];
  for (const nameKey of spotlightNames) {
    const repoObj = repos.find((r) => r.name === nameKey);
    if (repoObj) spotlightRepos.push(repoObj);
  }

  els.spotlightGrid.innerHTML = spotlightRepos
    .slice(0, 6)
    .map((repo, idx) => {
      const ov = (config.spotlightOverrides && config.spotlightOverrides[repo.name]) || {};
      const accent = ov.accent || LANGUAGE_COLORS[repo.language] || '#E63926';
      const title = ov.title || repo.name;
      const summary = ov.summary || repo.description || 'Live GitHub repository.';
      const highlights = ov.highlights || [
        `Primary stack: ${repo.language || 'Documentation / Mixed'}`,
        `Last pushed: ${formatDateShort(repo.pushed_at)}`
      ];

      return `
      <article class="feature-card">
        <div>
          <div class="feature-accent-bar" style="background-color:${accent};"></div>
          <div class="feature-top-row font-mono">
            <span>${escapeHtml(ov.label || `FEATURE 0${idx + 1}`)}</span>
            <span>${escapeHtml(repo.language || 'MULTI-TECH')} · ★ ${repo.stargazers_count}</span>
          </div>
          <h3 class="feature-title">${escapeHtml(title)}</h3>
          <p class="feature-summary">${escapeHtml(summary)}</p>
          <ul class="feature-highlights">
            ${highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
          </ul>
        </div>
        <div class="feature-footer">
          <span class="feature-meta font-mono">UPDATED ${escapeHtml(formatDateShort(repo.pushed_at))}</span>
          <button class="card-action-btn" type="button" data-open-repo="${escapeHtml(repo.name)}">
            OPEN DOSSIER →
          </button>
        </div>
      </article>
    `;
    })
    .join('');

  // Repo Filter Buttons
  const uniqueLangs = ['ALL', ...new Set(repos.map((r) => r.language || 'Docs / Other'))];
  if (!uniqueLangs.includes(state.activeLangFilter)) {
    state.activeLangFilter = 'ALL';
  }
  els.repoFilterBar.innerHTML = uniqueLangs
    .map(
      (lang) => `
      <button
        type="button"
        role="tab"
        aria-selected="${state.activeLangFilter === lang}"
        class="filter-btn ${state.activeLangFilter === lang ? 'is-active' : ''}"
        data-filter-lang="${escapeHtml(lang)}"
      >${escapeHtml(lang)}</button>
    `
    )
    .join('');

  renderRepoGrid(repos);
  renderTransmissionLog(events, repos);

  els.footerYear.textContent = String(new Date().getFullYear());
}

function renderRepoGrid(allRepos) {
  const q = state.searchQuery.trim().toLowerCase();
  const filtered = allRepos.filter((r) => {
    const langLabel = r.language || 'Docs / Other';
    if (state.activeLangFilter !== 'ALL' && langLabel !== state.activeLangFilter) {
      return false;
    }
    if (!q) return true;
    const hay = `${r.name} ${r.description || ''} ${langLabel} ${(r.topics || []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });

  filtered.sort((a, b) => {
    if (state.sortBy === 'stars') return (b.stargazers_count || 0) - (a.stargazers_count || 0);
    if (state.sortBy === 'size') return (b.size || 0) - (a.size || 0);
    if (state.sortBy === 'name') return a.name.localeCompare(b.name);
    return new Date(b.pushed_at).getTime() - new Date(a.pushed_at).getTime();
  });

  els.repoCountPill.textContent = `${filtered.length} OF ${allRepos.length} REPOS`;

  if (filtered.length === 0) {
    els.reposGrid.innerHTML = `<div class="empty-state font-mono">No repositories match "${escapeHtml(state.searchQuery)}". Try clearing filters.</div>`;
    return;
  }

  els.reposGrid.innerHTML = filtered
    .map((repo) => {
      const lang = repo.language || 'Docs / Other';
      const swatch = LANGUAGE_COLORS[lang] || LANGUAGE_COLORS.Other;
      return `
      <button type="button" class="repo-card" data-open-repo="${escapeHtml(repo.name)}">
        <div>
          <div class="repo-card-head">
            <h4 class="repo-name">${escapeHtml(repo.name)}</h4>
            <span class="repo-lang-badge">
              <span class="legend-swatch" style="background-color:${swatch};"></span>
              ${escapeHtml(lang)}
            </span>
          </div>
          <p class="repo-desc">${escapeHtml(repo.description || 'Repository source code and project documentation on GitHub.')}</p>
        </div>
        <div class="repo-meta-row">
          <span>★ ${repo.stargazers_count} · FORKS ${repo.forks_count}</span>
          <span>${escapeHtml(formatDateShort(repo.pushed_at))}</span>
        </div>
      </button>
    `;
    })
    .join('');
}

function renderTransmissionLog(events, repos) {
  if (events.length > 0) {
    els.eventsStatus.textContent = `${events.length} LIVE EVENTS`;
    els.eventsFeed.innerHTML = events
      .slice(0, 8)
      .map((ev) => {
        const repoName = ev.repo?.name || '';
        const typeLabel = ev.type.replace('Event', '').toUpperCase();
        let detail = '';
        if (ev.type === 'PushEvent') {
          const commits = ev.payload?.commits || [];
          detail = commits.length > 0 ? commits[0].message : `Pushed ${ev.payload?.size || 1} commit(s)`;
        } else if (ev.type === 'CreateEvent') {
          detail = `Created ${ev.payload?.ref_type || 'resource'} ${ev.payload?.ref || ''}`.trim();
        } else {
          detail = `${typeLabel} activity on GitHub`;
        }
        return `
        <li class="timeline-row">
          <div class="timeline-top">
            <span>${escapeHtml(typeLabel)}</span>
            <span>${escapeHtml(formatRelative(ev.created_at))}</span>
          </div>
          <p class="timeline-title">
            <a href="https://github.com/${escapeHtml(repoName)}" target="_blank" rel="noopener noreferrer">${escapeHtml(repoName)}</a>
          </p>
          <p class="timeline-sub">${escapeHtml(detail)}</p>
        </li>
      `;
      })
      .join('');
  } else {
    els.eventsStatus.textContent = 'LIVE WATCHING';
    const sorted = [...repos].sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at)).slice(0, 6);
    els.eventsFeed.innerHTML = sorted
      .map(
        (r) => `
        <li class="timeline-row">
          <div class="timeline-top">
            <span>LATEST PUSH</span>
            <span>${escapeHtml(formatDateShort(r.pushed_at))}</span>
          </div>
          <p class="timeline-title">
            <a href="${escapeHtml(r.html_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(r.full_name)}</a>
          </p>
          <p class="timeline-sub">${escapeHtml(r.description || `Updated ${r.default_branch} branch (${r.language || 'Repository'})`)}</p>
        </li>
      `
      )
      .join('');
  }

  // Chronological creation timeline
  const chrono = [...repos].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  els.repoTimeline.innerHTML = chrono
    .slice(0, 8)
    .map(
      (r) => `
      <li class="timeline-row">
        <div class="timeline-top">
          <span>CREATED ${escapeHtml(formatDateShort(r.created_at))}</span>
          <span>${escapeHtml(r.language || 'PROJECT')}</span>
        </div>
        <p class="timeline-title">
          <a href="${escapeHtml(r.html_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(r.name)}</a>
        </p>
        <p class="timeline-sub">${escapeHtml(r.description || 'Added to @sundaramtiwari26 GitHub archive.')}</p>
      </li>
    `
    )
    .join('');
}

function toTitleCase(str) {
  return String(str)
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ''))
    .join(' ');
}

/* ---------- Live Sync Controller ---------- */
async function performLiveSync({ force = false, silent = false } = {}) {
  if (!state.snapshot || !state.config) return;
  const username = state.config.username;

  els.syncIndicator.className = 'status-square is-syncing';
  els.syncBtnLabel.textContent = 'SYNCING...';

  try {
    const result = await syncLiveGitHub(username, state.snapshot, { force });
    state.snapshot = result.snapshot;
    renderAll();

    els.syncIndicator.className = 'status-square';
    els.syncBtnLabel.textContent = 'SYNCED LIVE';

    const rateText = result.rateLimit?.remaining ? ` · API QUOTA ${result.rateLimit.remaining}/${result.rateLimit.limit}` : '';
    const sourceLabel =
      result.source === 'live-updated'
        ? 'LIVE GITHUB UPDATED'
        : result.source === 'live-verified'
        ? 'LIVE VERIFIED (304)'
        : 'LIVE CACHE';

    els.syncDiagnostics.textContent = `${sourceLabel} · ${formatRelative(result.syncedAt)}${rateText}`;
    if (!silent) {
      showToast('PORTFOLIO SYNCED WITH GITHUB');
    }
  } catch (err) {
    els.syncIndicator.className = 'status-square is-error';
    els.syncBtnLabel.textContent = 'SNAPSHOT MODE';
    els.syncDiagnostics.textContent = `OFFLINE / RATE-LIMITED (${err.message}) · USING SNAPSHOT`;
    if (!silent) {
      showToast('USING CACHED GITHUB SNAPSHOT');
    }
  }
}

/* ---------- Repository Dossier Modal ---------- */
async function openRepoDossier(repoName) {
  const repos = state.snapshot?.repos || [];
  const repo = repos.find((r) => r.name === repoName);
  if (!repo) return;

  state.lastFocusedEl = document.activeElement;
  els.modalRepoMeta.textContent = `${repo.full_name.toUpperCase()} · ${repo.default_branch.toUpperCase()}`;
  els.modalRepoTitle.textContent = repo.name;
  els.modalRepoDesc.textContent = repo.description || 'Explore source files, recent commits, and documentation fetched live from GitHub.';
  els.modalGithubUrl.href = repo.html_url;

  if (repo.homepage) {
    els.modalHomepageUrl.href = repo.homepage;
    els.modalHomepageUrl.hidden = false;
  } else {
    els.modalHomepageUrl.hidden = true;
  }

  els.modalStatsRow.innerHTML = [
    `LANG: ${repo.language || 'Mixed'}`,
    `STARS: ${repo.stargazers_count}`,
    `FORKS: ${repo.forks_count}`,
    `SIZE: ${repo.size} KB`,
    `PUSHED: ${formatDateShort(repo.pushed_at)}`
  ]
    .map((label) => `<span class="modal-stat-pill">${escapeHtml(label)}</span>`)
    .join('');

  els.modalFilesList.innerHTML = '<li>Loading files from GitHub...</li>';
  els.modalCommitsList.innerHTML = '<li>Loading commits from GitHub...</li>';
  els.modalReadmeBody.textContent = 'Fetching live README.md from GitHub...';

  els.modal.hidden = false;
  document.body.style.overflow = 'hidden';
  els.modalCloseBtn.focus();

  try {
    const fallback = state.snapshot?.dossiers_by_repo?.[repo.name] || null;
    const dossier = await fetchRepoDossier(state.config.username, repo.name, repo.default_branch || 'main', fallback);

    if (dossier.files.length > 0) {
      els.modalFilesList.innerHTML = dossier.files
        .slice(0, 12)
        .map(
          (f) => `
          <li>
            <a href="${escapeHtml(f.html_url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(f.type === 'dir' ? `${f.name}/` : f.name)}</a>
            <span>${f.type === 'dir' ? 'DIR' : formatBytes(f.size)}</span>
          </li>
        `
        )
        .join('');
    } else {
      els.modalFilesList.innerHTML = '<li>Repository has no committed files yet.</li>';
    }

    if (dossier.commits.length > 0) {
      els.modalCommitsList.innerHTML = dossier.commits
        .map(
          (c) => `
          <li>
            <a href="${escapeHtml(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.message)}</a>
            <span class="font-mono">${escapeHtml(c.sha)}</span>
          </li>
        `
        )
        .join('');
    } else {
      els.modalCommitsList.innerHTML = '<li>No commits found.</li>';
    }

    if (dossier.readme) {
      els.modalReadmeBody.innerHTML = renderSafeMarkdown(dossier.readme);
    } else {
      els.modalReadmeBody.textContent = 'No README.md present in this repository yet.';
    }
  } catch {
    els.modalReadmeBody.textContent = 'Unable to reach GitHub API right now. Open repository directly on GitHub.';
  }
}

function closeRepoDossier() {
  els.modal.hidden = true;
  document.body.style.overflow = '';
  if (state.lastFocusedEl && typeof state.lastFocusedEl.focus === 'function') {
    state.lastFocusedEl.focus();
  }
}

function renderSafeMarkdown(md) {
  const escaped = escapeHtml(md);
  const lines = escaped.split('\n');
  let html = '';
  let inCode = false;

  for (const line of lines) {
    if (line.startsWith('```')) {
      html += inCode ? '</code></pre>' : '<pre><code>';
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      html += `${line}\n`;
      continue;
    }
    if (line.startsWith('### ')) {
      html += `<h3>${line.slice(4)}</h3>`;
    } else if (line.startsWith('## ')) {
      html += `<h2>${line.slice(3)}</h2>`;
    } else if (line.startsWith('# ')) {
      html += `<h1>${line.slice(2)}</h1>`;
    } else if (line.trim() === '---') {
      html += '<hr />';
    } else if (line.trim() === '') {
      html += '<br />';
    } else {
      const inline = line
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      html += `<p>${inline}</p>`;
    }
  }
  if (inCode) html += '</code></pre>';
  return html;
}

/* ---------- Event Wiring ---------- */
function bindEvents() {
  els.syncNowBtn?.addEventListener('click', () => performLiveSync({ force: true, silent: false }));
  els.footerSyncBtn?.addEventListener('click', () => performLiveSync({ force: true, silent: false }));

  els.mobileMenuBtn?.addEventListener('click', () => {
    const isHidden = els.mobileDrawer.hidden;
    els.mobileDrawer.hidden = !isHidden;
    els.mobileMenuBtn.setAttribute('aria-expanded', String(isHidden));
  });

  els.mobileDrawer?.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      els.mobileDrawer.hidden = true;
      els.mobileMenuBtn.setAttribute('aria-expanded', 'false');
    });
  });

  els.repoSearchInput?.addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    if (state.snapshot?.repos) renderRepoGrid(state.snapshot.repos);
  });

  els.repoSortSelect?.addEventListener('change', (e) => {
    state.sortBy = e.target.value;
    if (state.snapshot?.repos) renderRepoGrid(state.snapshot.repos);
  });

  els.repoFilterBar?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter-lang]');
    if (!btn) return;
    state.activeLangFilter = btn.getAttribute('data-filter-lang');
    els.repoFilterBar.querySelectorAll('.filter-btn').forEach((b) => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    if (state.snapshot?.repos) renderRepoGrid(state.snapshot.repos);
  });

  // Delegated open dossier
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('[data-open-repo]');
    if (trigger) {
      openRepoDossier(trigger.getAttribute('data-open-repo'));
    }
  });

  els.modalCloseBtn?.addEventListener('click', closeRepoDossier);
  els.modalBackdrop?.addEventListener('click', closeRepoDossier);
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !els.modal.hidden) {
      closeRepoDossier();
    }
  });

  els.copyPhoneBtn?.addEventListener('click', async () => {
    const phone = els.contactPhoneText.textContent.trim();
    try {
      await navigator.clipboard.writeText(phone);
      showToast(`COPIED: ${phone}`);
    } catch {
      showToast(`PHONE: ${phone}`);
    }
  });
}

/* ---------- Boot ---------- */
async function bootstrap() {
  initCurtain();
  initMotionEngine();
  bindEvents();

  try {
    const { snapshot, config } = await loadInitialSnapshot();
    state.snapshot = snapshot;
    state.config = config;
    renderAll();

    // Immediately check live GitHub API in background for any updates since snapshot
    await performLiveSync({ force: false, silent: true });

    // Background auto-sync every 5 minutes when tab is visible
    state.syncTimerId = setInterval(() => {
      if (!document.hidden) {
        performLiveSync({ force: false, silent: true });
      }
    }, 5 * 60 * 1000);
  } catch (err) {
    els.syncIndicator.className = 'status-square is-error';
    els.syncBtnLabel.textContent = 'DATA ERROR';
    showToast('FAILED TO LOAD PORTFOLIO DATA');
    console.error(err);
  }
}

bootstrap();
