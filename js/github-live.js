/**
 * Live GitHub Sync Engine
 * Dual-layer data loader:
 * 1. Instant local snapshot (data/github-snapshot.json) for 0ms first render
 * 2. Live GitHub REST API sync with ETag conditional requests + localStorage caching
 */

const GITHUB_API = 'https://api.github.com';
const CACHE_KEY = 'sundaram_gh_live_cache_v1';
const CACHE_TTL_MS = 60 * 1000; // 60s fresh window before background revalidation

export const LANGUAGE_COLORS = {
  Python: '#3572A5',
  C: '#555555',
  'C++': '#F34B7D',
  HTML: '#E34C26',
  CSS: '#563D7C',
  JavaScript: '#F1E05A',
  'Jupyter Notebook': '#DA5B0B',
  TypeScript: '#3178C6',
  Shell: '#89E051',
  Other: '#8A877E'
};

export async function loadInitialSnapshot() {
  const [snapshotRes, configRes] = await Promise.all([
    fetch('./data/github-snapshot.json', { cache: 'no-cache' }),
    fetch('./data/profile-config.json', { cache: 'no-cache' })
  ]);

  if (!snapshotRes.ok || !configRes.ok) {
    throw new Error('Failed to load initial portfolio data.');
  }

  const [snapshot, config] = await Promise.all([
    snapshotRes.json(),
    configRes.json()
  ]);

  return { snapshot, config };
}

function readCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache(payload) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

async function fetchWithEtag(url, prevEtag) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (prevEtag) {
    headers['If-None-Match'] = prevEtag;
  }

  const res = await fetch(url, { headers });
  const etag = res.headers.get('ETag');
  const remaining = res.headers.get('X-RateLimit-Remaining');
  const limit = res.headers.get('X-RateLimit-Limit');

  if (res.status === 304) {
    return { notModified: true, etag: prevEtag, remaining, limit };
  }
  if (!res.ok) {
    const err = new Error(`GitHub API ${res.status}`);
    err.status = res.status;
    err.remaining = remaining;
    throw err;
  }

  const data = await res.json();
  return { notModified: false, data, etag, remaining, limit };
}

/**
 * Fetch live updates from GitHub API.
 * Uses ETag headers so unchanged resources return 304 Not Modified without consuming rate limit.
 */
export async function syncLiveGitHub(username, currentSnapshot, { force = false } = {}) {
  const cached = readCache();
  const now = Date.now();

  if (!force && cached && cached.username === username && now - cached.fetchedAt < CACHE_TTL_MS) {
    return {
      snapshot: cached.snapshot,
      source: 'cache-fresh',
      syncedAt: cached.fetchedAt,
      rateLimit: cached.rateLimit || null
    };
  }

  const etags = (cached && cached.etags) || {};

  const [userRes, reposRes, eventsRes] = await Promise.all([
    fetchWithEtag(`${GITHUB_API}/users/${username}`, force ? null : etags.user),
    fetchWithEtag(`${GITHUB_API}/users/${username}/repos?per_page=100&sort=updated`, force ? null : etags.repos),
    fetchWithEtag(`${GITHUB_API}/users/${username}/events/public?per_page=30`, force ? null : etags.events)
  ]);

  const prevSnap = (cached && cached.snapshot) || currentSnapshot;

  const user = userRes.notModified ? prevSnap.user : userRes.data;
  const repos = reposRes.notModified ? prevSnap.repos : reposRes.data;
  const events = eventsRes.notModified ? prevSnap.events : eventsRes.data;

  // Check if any repo was pushed more recently than snapshot, and refresh its language breakdown
  const languagesByRepo = { ...(prevSnap.languages_by_repo || {}) };
  if (!reposRes.notModified) {
    const prevMap = new Map((prevSnap.repos || []).map((r) => [r.name, r.pushed_at]));
    const changedRepos = repos.filter((r) => !prevMap.has(r.name) || prevMap.get(r.name) !== r.pushed_at);

    // Fetch languages for newly added or newly pushed repos (bounded to top 6 to stay fast & friendly)
    await Promise.all(
      changedRepos.slice(0, 6).map(async (repo) => {
        try {
          const langRes = await fetch(`${GITHUB_API}/repos/${username}/${repo.name}/languages`, {
            headers: { Accept: 'application/vnd.github+json' }
          });
          if (langRes.ok) {
            languagesByRepo[repo.name] = await langRes.json();
          }
        } catch {
          // Keep existing or empty
        }
      })
    );
  }

  // Optional profile README (username/username)
  let profileReadme = prevSnap.profile_readme || null;
  try {
    const readmeRes = await fetchWithEtag(
      `${GITHUB_API}/repos/${username}/${username}/readme`,
      force ? null : etags.profileReadme
    );
    if (!readmeRes.notModified && readmeRes.data && readmeRes.data.content) {
      profileReadme = decodeBase64Utf8(readmeRes.data.content);
      etags.profileReadme = readmeRes.etag;
    }
  } catch {
    // Profile README repo may not exist yet — completely fine
  }

  const nextSnapshot = {
    generated_at: new Date().toISOString(),
    user,
    repos,
    languages_by_repo: languagesByRepo,
    events,
    profile_readme: profileReadme
  };

  const rateLimit = {
    remaining: reposRes.remaining ?? userRes.remaining ?? null,
    limit: reposRes.limit ?? userRes.limit ?? null
  };

  writeCache({
    username,
    fetchedAt: now,
    snapshot: nextSnapshot,
    etags: {
      user: userRes.etag,
      repos: reposRes.etag,
      events: eventsRes.etag,
      profileReadme: etags.profileReadme
    },
    rateLimit
  });

  const anyChanged = !userRes.notModified || !reposRes.notModified || !eventsRes.notModified;
  return {
    snapshot: nextSnapshot,
    source: anyChanged ? 'live-updated' : 'live-verified',
    syncedAt: now,
    rateLimit
  };
}

const dossierCache = new Map();

export async function fetchRepoDossier(username, repoName, defaultBranch = 'main', fallbackDossier = null) {
  const key = `${username}/${repoName}`;
  if (dossierCache.has(key)) {
    return dossierCache.get(key);
  }

  const [readmeResult, contentsResult, langsResult, commitsResult] = await Promise.allSettled([
    fetch(`${GITHUB_API}/repos/${username}/${repoName}/readme`, {
      headers: { Accept: 'application/vnd.github+json' }
    }),
    fetch(`${GITHUB_API}/repos/${username}/${repoName}/contents?ref=${encodeURIComponent(defaultBranch)}`, {
      headers: { Accept: 'application/vnd.github+json' }
    }),
    fetch(`${GITHUB_API}/repos/${username}/${repoName}/languages`, {
      headers: { Accept: 'application/vnd.github+json' }
    }),
    fetch(`${GITHUB_API}/repos/${username}/${repoName}/commits?per_page=5`, {
      headers: { Accept: 'application/vnd.github+json' }
    })
  ]);

  let readme = fallbackDossier?.readme ?? null;
  if (readmeResult.status === 'fulfilled' && readmeResult.value.ok) {
    const json = await readmeResult.value.json();
    if (json.content) readme = decodeBase64Utf8(json.content);
  }

  let files = fallbackDossier?.files ?? [];
  if (contentsResult.status === 'fulfilled' && contentsResult.value.ok) {
    const json = await contentsResult.value.json();
    if (Array.isArray(json)) {
      files = json.map((item) => ({
        name: item.name,
        type: item.type,
        size: item.size,
        html_url: item.html_url
      }));
    }
  }

  let languages = fallbackDossier?.languages ?? {};
  if (langsResult.status === 'fulfilled' && langsResult.value.ok) {
    languages = await langsResult.value.json();
  }

  let commits = fallbackDossier?.commits ?? [];
  if (commitsResult.status === 'fulfilled' && commitsResult.value.ok) {
    const json = await commitsResult.value.json();
    if (Array.isArray(json)) {
      commits = json.map((c) => ({
        sha: c.sha.slice(0, 7),
        message: (c.commit?.message || '').split('\n')[0],
        date: c.commit?.author?.date,
        url: c.html_url
      }));
    }
  }

  const dossier = { readme, files, languages, commits };
  const liveSucceeded =
    (readmeResult.status === 'fulfilled' && readmeResult.value.ok) ||
    (contentsResult.status === 'fulfilled' && contentsResult.value.ok) ||
    (commitsResult.status === 'fulfilled' && commitsResult.value.ok);
  if (liveSucceeded) {
    dossierCache.set(key, dossier);
  }
  return dossier;
}

function decodeBase64Utf8(b64) {
  const clean = b64.replace(/\s/g, '');
  const binary = atob(clean);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder('utf-8').decode(bytes);
}

export function computeLanguageBreakdown(repos, languagesByRepo) {
  const totals = {};
  let sumBytes = 0;

  for (const repo of repos) {
    const langMap = languagesByRepo?.[repo.name];
    if (langMap && Object.keys(langMap).length > 0) {
      for (const [lang, bytes] of Object.entries(langMap)) {
        totals[lang] = (totals[lang] || 0) + bytes;
        sumBytes += bytes;
      }
    } else if (repo.language) {
      const approx = Math.max(repo.size || 1, 1) * 100;
      totals[repo.language] = (totals[repo.language] || 0) + approx;
      sumBytes += approx;
    }
  }

  return Object.entries(totals)
    .map(([name, bytes]) => ({
      name,
      bytes,
      percent: sumBytes > 0 ? Math.round((bytes / sumBytes) * 1000) / 10 : 0,
      color: LANGUAGE_COLORS[name] || LANGUAGE_COLORS.Other
    }))
    .sort((a, b) => b.bytes - a.bytes);
}
