// Everything Whaaaam knows how to do without a screen: read a mod link, ask
// Modrinth and CurseForge about it, and give one verdict for the whole list.
// The page (app.js) and the command line (cli.js) both import this file, so
// they cannot answer the same list differently.

export const LOADERS = ["Forge", "Fabric", "NeoForge", "Quilt"];

const WORKERS = 8;
const DEADLINE_MS = 45_000;
const REQUEST_TIMEOUT_MS = 10_000;
const ATTEMPTS = 3;
const CACHE_TTL_MS = 24 * 3600 * 1000;

// A message written for the person who pasted the link. Any other error is
// internal: it goes to the console and the row gets a generic sentence.
class ProviderError extends Error {}

// The supported loader's proper name, or null. Exact on purpose: "Legacy
// Fabric" is not Fabric, and Paper or Datapack are not mod loaders.
export function normalizeLoader(loader) {
  const low = String(loader).toLowerCase();
  return LOADERS.find((known) => known.toLowerCase() === low) ?? null;
}

// 1.21.11 and 26.4 are releases; 26.4-rc-2, 1.21-pre3 and 23w13a are not.
export function isReleaseVersion(version) {
  return /^\d+(\.\d+)+$/.test(version);
}

// Names and rejected links come from third parties: a terminal would obey their
// control characters, and a newline would forge a row.
const plain = (text) => String(text).replace(/\p{Cc}+/gu, " ");

const byVersion = (a, b) => a.localeCompare(b, "en", { numeric: true });

function sortedPairs(pairs) {
  const unique = new Map(pairs.map((pair) => [pair.join("|"), pair]));
  return [...unique.values()].sort(([v1, l1], [v2, l2]) => byVersion(v2, v1) || l1.localeCompare(l2));
}

// ---- Links ----

const HOSTS = new Map([
  ["curseforge.com", "curseforge"],
  ["www.curseforge.com", "curseforge"],
  ["modrinth.com", "modrinth"],
  ["www.modrinth.com", "modrinth"],
]);

// Where the slug sits in each site's path. Anything after it (/files,
// /gallery, /version/…) is a page of the same mod.
const MOD_PATHS = {
  curseforge: /^\/minecraft\/[\w-]+\/([^/]+)/,
  modrinth: /^\/(?:mod|mods|project|plugin|datapack|modpack|shader|resourcepack)\/([^/]+)/,
};

const SLUG = /^[\w!@$()`.+,"'-]+$/;

// null for a foreign link, slug: null for a page of the site that is not a mod.
// With a slug, `url` is rebuilt without the paste's decoration; else it is the paste.
export function parseModUrl(text) {
  let url, slug;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const provider = /^https?:$/.test(url.protocol) && HOSTS.get(url.hostname);
  if (!provider) return null;
  const match = url.pathname.match(MOD_PATHS[provider]);
  try {
    slug = match && decodeURIComponent(match[1]);
  } catch {
    slug = null;
  }
  if (!slug || !SLUG.test(slug)) return { provider, slug: null, url: text };
  return { provider, slug, url: `https://${url.hostname}${match[0]}` };
}

// ---- Requests ----

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });
}

// Retries only what may clear by itself: a refused key never will.
async function getJSON(service, url, { signal, ...init }) {
  let problem;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (attempt > 1) await sleep(1000 * (attempt - 1), signal);
    let response;
    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch (err) {
      if (signal.aborted) throw signal.reason;
      problem = err.name === "TimeoutError" ? "timed out" : "could not be reached";
      continue;
    }
    if (response.ok) return response.json();
    const { status } = response;
    if (status === 404) throw new ProviderError(`Not found on ${service}`);
    if (status === 429) problem = "is rate-limiting requests";
    else if (status === 408 || status >= 500) problem = `is unavailable (HTTP ${status})`;
    else if (service === "CurseForge" && (status === 401 || status === 403)) {
      throw new ProviderError(`CurseForge rejected the API key (HTTP ${status}). Check your key.`);
    } else throw new ProviderError(`${service} refused the request (HTTP ${status})`);
  }
  throw new ProviderError(`${service} ${problem}`);
}

// ---- Modrinth ----

const MODRINTH = "https://api.modrinth.com/v2";

// Looks up the whole list at once and returns a finder, because a link may carry
// a slug or an id. Ids are case-sensitive and win: another project's slug may
// spell the same letters. Modrinth allows 300 requests a minute.
async function modrinthProjects(slugs, signal) {
  const byId = new Map(), bySlug = new Map();
  for (let i = 0; i < slugs.length; i += 100) {
    const ids = encodeURIComponent(JSON.stringify(slugs.slice(i, i + 100)));
    for (const project of await getJSON("Modrinth", `${MODRINTH}/projects?ids=${ids}`, { signal })) {
      byId.set(project.id, project);
      if (project.slug) bySlug.set(project.slug.toLowerCase(), project);
    }
  }
  return (link) => byId.get(link) ?? bySlug.get(link.toLowerCase());
}

async function checkModrinth(project, signal) {
  const versions = await getJSON(
    "Modrinth", `${MODRINTH}/project/${encodeURIComponent(project.id)}/version?include_changelog=false`, { signal }
  );
  return {
    id: project.id,
    slug: project.slug,
    name: project.title,
    versions: sortedPairs(versions.flatMap((file) => pairsOf(file.game_versions, file.loaders.map(normalizeLoader)))),
  };
}

function pairsOf(versions, loaders) {
  return versions.filter(isReleaseVersion)
    .flatMap((version) => loaders.filter(Boolean).map((loader) => [version, loader]));
}

// ---- CurseForge ----

const CURSEFORGE = "https://api.curseforge.com/v1";
const MINECRAFT = 432;
const PAGE = 50;
const MAX_FILES = 2000;
// Its modLoader numbers. 0 is "any", 2 Cauldron, 3 LiteLoader: not supported.
const CURSEFORGE_LOADERS = { 1: "Forge", 4: "Fabric", 5: "Quilt", 6: "NeoForge" };

async function checkCurseForge(slug, apiKey, signal) {
  if (!apiKey) throw new ProviderError("CurseForge needs your own API key to check this mod");
  // no-store: CurseForge's API terms forbid saving or caching its data, and
  // that includes the browser's own HTTP cache. redirect: following one would
  // hand the key header to another host.
  const init = { signal, cache: "no-store", redirect: "error", headers: { Accept: "application/json", "x-api-key": apiKey } };
  const query = new URLSearchParams({ gameId: MINECRAFT, slug });
  const { data } = await getJSON("CurseForge", `${CURSEFORGE}/mods/search?${query}`, init);
  if (!data?.length) throw new ProviderError(`No mod called '${slug}' on CurseForge`);
  const mod = data.reduce((best, m) => ((m.downloadCount ?? 0) > (best.downloadCount ?? 0) ? m : best));

  let pairs = (mod.latestFilesIndexes ?? [])
    .flatMap((entry) => pairsOf([entry.gameVersion], [CURSEFORGE_LOADERS[entry.modLoader]]));
  // Rare: a mod with no usable index. Read its whole file list instead.
  if (!pairs.length) pairs = await curseForgeFilePairs(mod.id, init);
  return { id: String(mod.id), slug, name: mod.name, versions: sortedPairs(pairs) };
}

async function curseForgeFilePairs(id, init) {
  const pairs = [];
  for (let index = 0; index < MAX_FILES; index += PAGE) {
    const { data } = await getJSON("CurseForge", `${CURSEFORGE}/mods/${encodeURIComponent(id)}/files?index=${index}&pageSize=${PAGE}`, init);
    for (const file of data) {
      let loaders = file.gameVersions.map(normalizeLoader).filter(Boolean);
      if (!loaders.length) {
        // A file that names no loader anywhere adds nothing: guessing would put
        // a made-up loader in the verdict.
        const named = file.fileName.toLowerCase().match(/neo-?forge|forge|fabric|quilt/);
        loaders = named ? [normalizeLoader(named[0].replace("-", ""))] : [];
      }
      pairs.push(...pairsOf(file.gameVersions, loaders));
    }
    if (data.length < PAGE) return pairs;
  }
  throw new ProviderError("This mod has too many files to read on CurseForge");
}

// ---- Checking a list ----

// `storage` is sessionStorage in the page: the browser empties it when the tab
// closes. A storage that is full or blocked only costs a slower re-check.
export function storageCache(storage) {
  return {
    get(slug) {
      try {
        const { at, mod } = JSON.parse(storage.getItem(`modrinth:${slug}`));
        const whole = mod.versions.every((pair) => Array.isArray(pair) && pair.length === 2);
        return whole && Date.now() - at < CACHE_TTL_MS ? mod : null;
      } catch {
        return null;
      }
    },
    set(slug, mod) {
      try {
        storage.setItem(`modrinth:${slug}`, JSON.stringify({ at: Date.now(), mod }));
      } catch { /* the answer is still on screen */ }
    },
  };
}

export function wasChecked(mod) {
  return Boolean(mod.versions?.length);
}

function dedupe(rows) {
  const seen = new Set();
  return rows.filter((mod) => {
    const key = mod.id ? `${mod.provider}|${mod.id}` : `url|${mod.url}`;
    return !seen.has(key) && seen.add(key);
  });
}

// One row per mod, in the order pasted. A mod that could not be checked comes
// back as a row with an `error`, never dropped. Rejects only when `signal`
// aborts; running past `deadline` marks the unfinished rows `timed_out`.
export async function checkUrls(urls, { apiKey = "", cache = null, signal, deadline = DEADLINE_MS } = {}) {
  const outOfTime = AbortSignal.timeout(deadline);
  const stop = signal ? AbortSignal.any([signal, outOfTime]) : outOfTime;

  const jobs = [...new Set(urls)].map((url) => {
    const link = parseModUrl(url);
    return { url, ...link, cached: link?.provider === "modrinth" && link.slug ? cache?.get(link.slug) : null };
  });
  const wanted = jobs.filter((job) => job.provider === "modrinth" && job.slug && !job.cached).map((job) => job.slug);
  const projects = modrinthProjects([...new Set(wanted)], stop);
  projects.catch(() => {}); // reported by each row that awaits it

  async function check({ url, provider, slug, cached }) {
    try {
      if (!slug) throw new ProviderError("Not a CurseForge or Modrinth mod link");
      if (cached) return { ...cached, provider, url };
      if (provider === "curseforge") return { provider, url, ...(await checkCurseForge(slug, apiKey, stop)) };
      const project = (await projects)(slug);
      if (!project) throw new ProviderError("Not found on Modrinth");
      const mod = await checkModrinth(project, stop);
      cache?.set(slug, mod);
      return { provider, url, ...mod };
    } catch (err) {
      if (signal?.aborted) throw signal.reason;
      if (err instanceof ProviderError) return { url, error: err.message };
      if (outOfTime.aborted) return { url, error: "Not fetched before the check ran out of time", timed_out: true };
      console.error("check failed for", plain(url), plain(err.message));
      return { url, error: "This mod could not be checked right now" };
    }
  }

  const rows = [];
  let next = 0;
  await Promise.all(Array.from({ length: WORKERS }, async () => {
    while (next < jobs.length) {
      const i = next++;
      rows[i] = await check(jobs[i]);
    }
  }));
  return dedupe(rows).map((mod) => ({ ...mod, url: plain(mod.url), ...(mod.name && { name: plain(mod.name) }) }));
}

// ---- Verdict ----

// The one answer about the whole list. Three rules hold it together:
//   1. A mod that could not be checked is never dropped from the total.
//   2. Filters do not change the verdict, unless the user forces one: then it
//      narrows every mod's versions, and a mod left with none still counts.
//   3. "All your mods are compatible" requires zero unchecked mods.
// `headline` is the version and loader inside the sentence, for display; `keys`
// is the same answer as "version|Loader", to mark the mods outside it.
export function computeCompatibility(mods, uncheckedCount, timedOut = 0, onlyVersion = "", onlyLoader = "") {
  const total = mods.length + uncheckedCount;
  const verdict = (type, text, headline = "", keys = []) => ({ type, text, headline, keys });
  const RETRY = "Check again to fetch the rest.";
  // A typo'd link and a slow one need different remedies, so name both causes.
  const outstanding = timedOut === uncheckedCount
    ? `the check ran out of time before ${timedOut} could be fetched`
    : `${uncheckedCount} could not be checked, ${timedOut} of them because the check ran out of time`;

  if (!total) return verdict("bad", "No mods to check");
  if (!mods.length) {
    return timedOut
      ? verdict("warning", `None of your ${total} mods were fetched — ${outstanding}. ${RETRY}`)
      : verdict("bad", `None of your ${total} mods could be checked — see the reasons below`);
  }

  const perMod = mods.map((mod) => new Set(
    mod.versions
      .filter(([v, l]) => (!onlyVersion || v === onlyVersion) && (!onlyLoader || l === onlyLoader))
      .map((pair) => pair.join("|"))
  ));
  const shared = [...perMod[0]].filter((key) => perMod.every((keys) => keys.has(key)));

  if (shared.length) {
    const best = new Map();
    for (const [version, loader] of shared.map((key) => key.split("|"))) {
      if (!best.has(loader) || byVersion(version, best.get(loader)) > 0) best.set(loader, version);
    }
    const headline = [...best].sort(([a], [b]) => a.localeCompare(b))
      .map(([loader, version]) => `${loader} ${version}`).join(" & ");
    if (!uncheckedCount) return verdict("good", `All your mods are compatible with ${headline}`, headline, shared);
    const gap = timedOut ? `${outstanding}. ${RETRY}` : `${uncheckedCount} could not be checked`;
    return verdict("warning", `${mods.length} of your ${total} mods share: ${headline} — ${gap}`, headline, shared);
  }

  // Cut short: having found no shared version yet is not evidence of none.
  if (timedOut) {
    return verdict("warning",
      `Only ${mods.length} of your ${total} mods were fetched — ${outstanding}. This is not a full answer yet. ${RETRY}`);
  }

  const counts = new Map();
  for (const key of perMod.flatMap((keys) => [...keys])) counts.set(key, (counts.get(key) ?? 0) + 1);
  if (!counts.size) {
    const label = [onlyLoader, onlyVersion].filter(Boolean).join(" ");
    return verdict("bad", label ? `None of your mods have ${label} (0/${total})` : "No version information for these mods");
  }
  const [key, count] = [...counts].reduce((top, entry) => (entry[1] > top[1] ? entry : top));
  const headline = key.split("|").reverse().join(" ");
  return count / total >= 0.5
    ? verdict("warning", `Most of your mods share: ${headline} (${count}/${total})`, headline, [key])
    : verdict("bad", `No version works for all your mods. The closest is ${headline} (${count}/${total}).`, headline, [key]);
}

// ---- Exports ----

// Names come from third parties: no links, images, HTML or extra lines.
const mdText = (value) => String(value).replace(/\s+/g, " ").replace(/[\\`*_[\]<>&~]/g, "\\$&");

export function toMarkdown(rows) {
  const lines = rows.flatMap((mod) => [
    `- **${mdText(mod.name || mod.url)}** (${mod.provider || "?"})`,
    ...(wasChecked(mod)
      ? mod.versions.map(([version, loader]) => `  - ${version} → ${loader}`)
      : [`  - Could not be checked: ${mod.error || "no versions returned"}`]),
  ]);
  return `# Whaaaam\n\n${lines.join("\n")}\n`;
}

function csvCell(value) {
  // Mod names come from third parties. A leading =, +, - or @ makes the cell a
  // formula when the export is opened in Excel or Sheets. So may one after a
  // semicolon or tab, where that is the separator, and the full-width signs.
  const text = String(value).replace(/(?<=^|[;\t\r\n])(?=[\s"]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20\t\r])/g, "'");
  return `"${text.replaceAll('"', '""')}"`;
}

export function toCSV(rows) {
  const lines = rows.flatMap((mod) => {
    const line = (version, loader, status) =>
      [mod.name || mod.url, mod.provider || "?", version, loader, mod.url, status].map(csvCell).join(",");
    return wasChecked(mod)
      ? mod.versions.map(([version, loader]) => line(version, loader, "ok"))
      : [line("", "", mod.error || "unchecked")];
  });
  return `Mod Name,Provider,Version,Loader,URL,Status\n${lines.join("\n")}\n`;
}
