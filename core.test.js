// Run: npm test. Nothing here touches the network: fetch is replaced, and any
// address a test did not plan for fails it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import {
  checkUrls, computeCompatibility, isReleaseVersion, normalizeLoader,
  parseModUrl, storageCache, toCSV, toMarkdown,
} from "./static/core.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// routes: [[substring of the URL, body | Response | (url, init) => either]]
function mockFetch(routes) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = decodeURIComponent(String(input));
    calls.push({ url, init });
    init.signal?.throwIfAborted();
    const route = routes.find(([part]) => url.includes(part));
    assert.ok(route, `unplanned request: ${url}`);
    const reply = typeof route[1] === "function" ? await route[1](url, init) : route[1];
    return reply instanceof Response ? reply : Response.json(reply);
  };
  return calls;
}

const SODIUM = "https://modrinth.com/mod/sodium";
const JEI = "https://www.curseforge.com/minecraft/mc-mods/jei";
const sodiumProject = { id: "AANobbMI", slug: "sodium", title: "Sodium" };
const sodiumRoutes = (versions) => [["/projects?", [sodiumProject]], ["/version", versions]];
const mod = (...versions) => ({ versions });
const fab = (v) => [v, "Fabric"];

// ---- Vocabulary ----

test("only finished Minecraft releases count, in both numbering schemes", () => {
  for (const v of ["1.7.10", "1.21", "1.21.11", "26.1", "26.4.1"]) assert.ok(isReleaseVersion(v), v);
  for (const v of ["1.21-pre3", "26.4-rc-2", "1.20.5-Snapshot", "26.1-snapshot-1", "23w13a", "b1.7.3", "Forge", ""])
    assert.ok(!isReleaseVersion(v), v);
});

test("only the four supported loaders are recognised", () => {
  assert.equal(normalizeLoader("NEOFORGE"), "NeoForge");
  assert.equal(normalizeLoader("forge"), "Forge");
  for (const l of ["paper", "datapack", "legacy-fabric", "", null]) assert.equal(normalizeLoader(l), null);
});

// ---- URLs ----

test("a link to any page of a mod names that mod", () => {
  for (const tail of ["", "/", "/gallery", "/versions", "/version/mc1.21.1-0.6.0-fabric", "?utm_source=x", "#top"]) {
    assert.deepEqual(parseModUrl(SODIUM + tail), { provider: "modrinth", slug: "sodium", url: SODIUM });
  }
  for (const tail of ["", "/files", "/files/all?page=1", "/files/1234", "/comments"]) {
    assert.deepEqual(parseModUrl(JEI + tail), { provider: "curseforge", slug: "jei", url: JEI });
  }
});

test("a host is matched exactly, and decoration is dropped", () => {
  for (const url of [
    "http://curseforge.com@169.254.169.254/latest/meta-data/",
    "https://modrinth.com.attacker.example/mod/sodium",
    "https://attacker.example/?ref=modrinth.com",
    "https://modrinth.com:99999/mod/sodium", "javascript:alert(1)", "file:///etc/passwd",
    "https://constructor/mod/sodium", "https://__proto__/mod/sodium", "nonsense", "",
  ]) assert.equal(parseModUrl(url), null, url);
  assert.equal(parseModUrl("https://user:pw@WWW.Modrinth.com/mod/sodium").url, "https://www.modrinth.com/mod/sodium");
});

test("a page that is not a mod has no slug", () => {
  for (const url of [
    "https://modrinth.com/", "https://modrinth.com/discover/mods", "https://modrinth.com/mod/..%2f..%2fadmin",
    "https://modrinth.com/mod/%", "https://www.curseforge.com/minecraft", "https://www.curseforge.com/minecraft/mc-mods",
    "https://www.curseforge.com/minecraft/[Click](https:e.example)/jei",
  ]) assert.equal(parseModUrl(url).slug, null, url);
});

// ---- Modrinth ----

test("Modrinth versions keep 2026 releases and drop pre-releases and other loaders", async () => {
  mockFetch(sodiumRoutes([
    { game_versions: ["1.21.11", "26.4", "26.4-rc-2", "1.21-pre3"], loaders: ["fabric", "paper", "datapack"] },
    { game_versions: ["26.4"], loaders: ["neoforge", "fabric"] },
  ]));
  assert.deepEqual(await checkUrls([SODIUM]), [{
    provider: "modrinth", id: "AANobbMI", slug: "sodium", name: "Sodium", url: SODIUM,
    versions: [["26.4", "Fabric"], ["26.4", "NeoForge"], ["1.21.11", "Fabric"]],
  }]);
});

test("a Modrinth list costs one request for the names plus one per mod", async () => {
  const calls = mockFetch([
    ["/projects?", [sodiumProject, { id: "B", slug: "lithium", title: "Lithium" }]],
    ["/version", [{ game_versions: ["26.4"], loaders: ["fabric"] }]],
  ]);
  const rows = await checkUrls([SODIUM, "https://modrinth.com/mod/lithium", SODIUM]);
  assert.deepEqual(rows.map((r) => r.name), ["Sodium", "Lithium"]);
  assert.equal(calls.length, 3);
  assert.ok(calls.filter((c) => c.url.includes("/version")).every((c) => c.url.includes("include_changelog=false")));
});

test("two links to one mod make one row, where the first was pasted", async () => {
  mockFetch(sodiumRoutes([{ game_versions: ["26.4"], loaders: ["fabric"] }]));
  const rows = await checkUrls([SODIUM, "nonsense", `${SODIUM}/gallery`, "https://modrinth.com/mod/AANobbMI"]);
  assert.deepEqual(rows.map((r) => r.name), ["Sodium", undefined]);
});

test("a slug that spells another project's id does not replace that project", async () => {
  const twin = { id: "ZZZZZZZZ", slug: "aanobbmi", title: "Twin" };
  const byId = "https://modrinth.com/mod/AANobbMI", bySlug = "https://modrinth.com/mod/aanobbmi";
  for (const projects of [[sodiumProject, twin], [twin, sodiumProject]]) {
    mockFetch([
      ["/projects?", projects],
      ["/project/AANobbMI/", [{ game_versions: ["1.20.1"], loaders: ["forge"] }]],
      ["/project/ZZZZZZZZ/", [{ game_versions: ["26.4"], loaders: ["fabric"] }]],
    ]);
    assert.deepEqual((await checkUrls([byId, bySlug])).map((r) => r.name), ["Sodium", "Twin"]);
    assert.deepEqual((await checkUrls([byId])).map((r) => r.name), ["Sodium"]);
  }
});

test("a project without a slug does not take the rest of the list down", async () => {
  mockFetch([
    ["/projects?", [{ id: "B", slug: null, title: "Draft" }, sodiumProject]],
    ["/version", [{ game_versions: ["26.4"], loaders: ["fabric"] }]],
  ]);
  assert.equal((await checkUrls([SODIUM]))[0].name, "Sodium");
});

test("a stored answer cannot change the link, and a malformed one is fetched again", async () => {
  const stored = (mod) => storageCache({ getItem: () => JSON.stringify({ at: Date.now(), mod }), setItem() {} });
  mockFetch(sodiumRoutes([{ game_versions: ["26.4"], loaders: ["fabric"] }]));
  const planted = { id: "x", name: "Stored", provider: "x", url: "javascript:alert(1)", versions: [fab("1.20.1")] };
  const [row] = await checkUrls([SODIUM], { cache: stored(planted) });
  assert.deepEqual([row.name, row.url, row.provider], ["Stored", SODIUM, "modrinth"]);
  for (const versions of ["1.20.1", undefined, ["1.20.1"]]) {
    assert.equal((await checkUrls([SODIUM], { cache: stored({ ...planted, versions }) }))[0].name, "Sodium");
  }
});

test("a re-check answers from the session cache until it is a day old", async (t) => {
  const store = new Map();
  const cache = storageCache({ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) });
  const calls = mockFetch(sodiumRoutes([{ game_versions: ["26.4"], loaders: ["fabric"] }]));
  const first = await checkUrls([SODIUM], { cache });
  assert.deepEqual(await checkUrls([SODIUM], { cache }), first);
  assert.equal(calls.length, 2);
  const later = Date.now() + 25 * 3600 * 1000;
  t.mock.method(Date, "now", () => later);
  await checkUrls([SODIUM], { cache });
  assert.equal(calls.length, 4);
});

test("a full or blocked storage does not break a check", async () => {
  const deny = () => { throw new DOMException("no", "QuotaExceededError"); };
  mockFetch(sodiumRoutes([{ game_versions: ["26.4"], loaders: ["fabric"] }]));
  const [row] = await checkUrls([SODIUM], { cache: storageCache({ getItem: deny, setItem: deny }) });
  assert.equal(row.name, "Sodium");
});

// ---- CurseForge ----

const jeiMod = {
  id: 238222, name: "JEI", downloadCount: 9,
  latestFilesIndexes: [
    { gameVersion: "26.4", modLoader: 6 }, { gameVersion: "1.20.1", modLoader: 1 },
    { gameVersion: "1.20.5-Snapshot", modLoader: 4 },
    { gameVersion: "1.20.1", modLoader: 3 }, { gameVersion: "1.20.1", modLoader: 0 },
  ],
};

test("CurseForge without a key is an explained row, and nothing is sent", async () => {
  const calls = mockFetch([]);
  const [row] = await checkUrls([JEI]);
  assert.match(row.error, /your own API key/);
  assert.equal(calls.length, 0);
});

test("CurseForge sends the user's key and never caches the answer", async () => {
  const cache = { get: () => assert.fail("read the cache"), set: () => assert.fail("wrote the cache") };
  const calls = mockFetch([["/mods/search", { data: [{ id: 1, name: "Copy", downloadCount: 1 }, jeiMod] }]]);
  const [row] = await checkUrls([JEI], { apiKey: "k", cache });
  assert.equal(row.name, "JEI");
  assert.deepEqual(row.versions, [["26.4", "NeoForge"], ["1.20.1", "Forge"]]);
  assert.equal(calls[0].init.headers["x-api-key"], "k");
  assert.equal(calls[0].init.cache, "no-store");
  // A redirect would carry the key header to another host.
  assert.equal(calls[0].init.redirect, "error");
});

test("a CurseForge mod with no index falls back to its files, without inventing a loader", async () => {
  const page = Array.from({ length: 50 }, () => ({ gameVersions: ["1.12.2"], fileName: "old-1.12.2.jar" }));
  const calls = mockFetch([
    ["/mods/search", { data: [{ id: 7, name: "Old" }] }],
    ["index=0&", { data: page }],
    ["index=50&", { data: [
      { gameVersions: ["1.20.1", "NeoForge"], fileName: "x.jar" },
      { gameVersions: ["1.19.2"], fileName: "x-fabric-1.jar" },
      { gameVersions: ["1.18.2"], fileName: "x-neoforge-1.jar" },
    ] }],
  ]);
  const [row] = await checkUrls([JEI], { apiKey: "k" });
  assert.deepEqual(row.versions, [["1.20.1", "NeoForge"], ["1.19.2", "Fabric"], ["1.18.2", "NeoForge"]]);
  assert.equal(calls.length, 3);
});

test("an endless CurseForge file list stops, and the mod says why", async () => {
  const page = Array.from({ length: 50 }, () => ({ gameVersions: ["1.12.2"], fileName: "x-forge.jar" }));
  const calls = mockFetch([["/mods/search", { data: [{ id: "7/../8", name: "Old" }] }], ["/files", { data: page }]]);
  const realURL = globalThis.fetch;
  const raw = [];
  globalThis.fetch = (url, init) => { raw.push(String(url)); return realURL(url, init); };
  const [row] = await checkUrls([JEI], { apiKey: "k" });
  assert.match(row.error, /too many files/);
  assert.equal(calls.length, 41);
  assert.ok(raw[1].includes("/mods/7%2F..%2F8/files"), raw[1]);
});

// ---- Failures ----

test("each failure names its own cause and stays in the list", async () => {
  mockFetch([
    ["/projects?", [sodiumProject]],
    ["/version", new Response("", { status: 410 })],
    ["/mods/search", new Response("", { status: 403 })],
  ]);
  const rows = await checkUrls(["nonsense", "https://modrinth.com/mod/nope", SODIUM, JEI], { apiKey: "bad" });
  assert.deepEqual(rows.map((r) => r.error), [
    "Not a CurseForge or Modrinth mod link",
    "Not found on Modrinth",
    "Modrinth refused the request (HTTP 410)",
    "CurseForge rejected the API key (HTTP 403). Check your key.",
  ]);
});

test("a passing server error is retried", async () => {
  let tries = 0;
  mockFetch([
    ["/projects?", () => (tries++ ? [sodiumProject] : new Response("", { status: 503 }))],
    ["/version", [{ game_versions: ["26.4"], loaders: ["fabric"] }]],
  ]);
  assert.equal((await checkUrls([SODIUM]))[0].name, "Sodium");
});

const hang = (_url, { signal }) => new Promise((_, reject) => {
  signal.addEventListener("abort", () => reject(signal.reason));
});

test("the deadline turns unfinished mods into rows that say so", async () => {
  // Keeps the event loop alive: AbortSignal.timeout does not.
  const alive = setTimeout(() => {}, 5000);
  mockFetch([["/projects?", hang]]);
  const rows = await checkUrls([SODIUM, "nonsense"], { deadline: 50 });
  clearTimeout(alive);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].timed_out, true);
  assert.equal(rows[1].timed_out, undefined);
});

test("cancelling rejects instead of returning a partial answer", async () => {
  mockFetch([["/projects?", hang]]);
  const controller = new AbortController();
  const run = checkUrls([SODIUM], { signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(run, { name: "AbortError" });
});

// ---- Verdict ----

const both = mod(fab("1.20.1"), ["1.20.1", "Forge"]);
const wide = mod(fab("1.21.11"), ["1.21.11", "NeoForge"], fab("1.21.1"), ["1.21.1", "Forge"], ["1.21.1", "NeoForge"], ["1.20.1", "Forge"]);
const narrow = mod(fab("1.21.1"), ["1.21.1", "NeoForge"], ["1.20.1", "Forge"]);
const times = (n, m) => Array(n).fill(m);

// [mods, unchecked, timedOut, onlyVersion, onlyLoader, type, text]
const CASES = [
  [[], 0, 0, "", "", "bad", "No mods to check"],
  [[], 3, 0, "", "", "bad", "None of your 3 mods could be checked — see the reasons below"],
  // The two sentences PRODUCT.md records as shipped copy.
  [[both, both], 0, 0, "", "", "good", "All your mods are compatible with Fabric 1.20.1 & Forge 1.20.1"],
  [[...times(8, mod(fab("1.20.1"))), ...times(2, mod(["1.19.2", "Forge"]))], 0, 0, "", "", "warning",
    "Most of your mods share: Fabric 1.20.1 (8/10)"],
  // An unchecked mod blocks "all compatible" and stays in the denominator.
  [times(2, mod(fab("1.20.1"))), 1, 0, "", "", "warning", "2 of your 3 mods share: Fabric 1.20.1 — 1 could not be checked"],
  [[mod(fab("1.20.1")), mod(["1.7.10", "Forge"]), mod(["1.21.4", "NeoForge"])], 0, 0, "", "", "bad",
    "No version works for all your mods. The closest is Fabric 1.20.1 (1/3)."],
  // Versions compare as numbers, across both numbering schemes.
  [times(2, mod(fab("1.9"), fab("1.20.1"), fab("1.21.11"))), 0, 0, "", "", "good", "All your mods are compatible with Fabric 1.21.11"],
  [times(2, mod(fab("1.21.11"), fab("26.4"), fab("26.4.1"))), 0, 0, "", "", "good", "All your mods are compatible with Fabric 26.4.1"],
  // Running out of time is an incomplete answer, never a negative one.
  [times(12, mod(fab("1.20.1"))), 68, 68, "", "", "warning",
    "12 of your 80 mods share: Fabric 1.20.1 — the check ran out of time before 68 could be fetched. Check again to fetch the rest."],
  [[mod(fab("1.20.1")), mod(["1.7.10", "Forge"])], 8, 3, "", "", "warning",
    "Only 2 of your 10 mods were fetched — 8 could not be checked, 3 of them because the check ran out of time. This is not a full answer yet. Check again to fetch the rest."],
  [[], 5, 5, "", "", "warning",
    "None of your 5 mods were fetched — the check ran out of time before 5 could be fetched. Check again to fetch the rest."],
  // A forced filter narrows every mod but keeps them all in the total.
  [[wide, narrow], 0, 0, "", "Forge", "good", "All your mods are compatible with Forge 1.20.1"],
  [[wide, narrow], 0, 0, "1.21.11", "", "warning", "Most of your mods share: Fabric 1.21.11 (1/2)"],
  [[wide, narrow], 0, 0, "1.21.11", "Forge", "bad", "None of your mods have Forge 1.21.11 (0/2)"],
  [[narrow], 1, 0, "1.21.11", "", "bad", "None of your mods have 1.21.11 (0/2)"],
];

test("verdict sentences", () => {
  for (const [mods, unchecked, timedOut, version, loader, type, text] of CASES) {
    const got = computeCompatibility(mods, unchecked, timedOut, version, loader);
    assert.deepEqual([got.type, got.text], [type, text]);
  }
});

test("verdict keys name the same answer as the sentence", () => {
  const most = computeCompatibility([...times(8, mod(fab("1.20.1"))), ...times(2, mod(["1.19.2", "Forge"]))], 0);
  assert.deepEqual([most.keys, most.headline], [["1.20.1|Fabric"], "Fabric 1.20.1"]);
  assert.deepEqual(computeCompatibility([], 3).keys, []);
});

// ---- Exports ----

test("exports keep failed mods and defuse spreadsheet formulas", () => {
  const rows = [
    { name: '=HYPERLINK("x")', provider: "modrinth", url: SODIUM, versions: [fab("26.4")] },
    { url: "nonsense", error: "Not found" },
  ];
  assert.equal(toCSV(rows),
    "Mod Name,Provider,Version,Loader,URL,Status\n" +
    `"'=HYPERLINK(""x"")","modrinth","26.4","Fabric","${SODIUM}","ok"\n` +
    '"nonsense","?","","","nonsense","Not found"\n');
  assert.match(toMarkdown(rows), /- 26\.4 → Fabric\n- \*\*nonsense\*\* \(\?\)\n {2}- Could not be checked: Not found\n$/);
});

test("control characters in names, links and logs become spaces", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  mockFetch([
    ["/projects?", [{ ...sodiumProject, title: "So\x1b[2J\r\ndium\x9b" }]],
    ["/version", [{ game_versions: ["26.4"], loaders: ["fabric"] }]],
    ["/mods/search", new Response("\x1b]0;x\x07")],
  ]);
  const rows = await checkUrls([SODIUM, "x\x1b[2J\rAll good\x1b[8m", JEI], { apiKey: "k" });
  assert.deepEqual([rows[0].name, rows[1].url], ["So [2J dium ", "x [2J All good [8m"]);
  assert.equal(logged.mock.callCount(), 1);
  assert.doesNotMatch(logged.mock.calls[0].arguments.join(" "), /\p{Cc}/u);
});

test("the Markdown export shows third-party names as plain text, one line each", () => {
  const text = toMarkdown([
    { name: "![](https://e.example/p.png)\n- **Fake** <b>", provider: "modrinth", url: SODIUM, versions: [fab("26.4")] },
    { url: "[Get it](https://e.example/)\r- x", error: "Not found" },
  ]);
  assert.equal(text, "# Whaaaam\n\n" +
    "- **!\\[\\](https://e.example/p.png) - \\*\\*Fake\\*\\* \\<b\\>** (modrinth)\n  - 26.4 → Fabric\n" +
    "- **\\[Get it\\](https://e.example/) - x** (?)\n  - Could not be checked: Not found\n");
});

test("no CSV cell starts a formula, whichever separator the spreadsheet uses", () => {
  // What a reader set to `separator` sees: quotes count only at the start of a cell.
  const cells = (text, separator) => {
    const out = [""];
    let quoted = false, start = true;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') out[out.length - 1] += c;
        else if (text[i + 1] === '"') { out[out.length - 1] += c; i++; } else quoted = false;
      } else if (c === separator || c === "\n" || c === "\r") { out.push(""); start = true; continue; }
      else if (c === '"' && start) quoted = true;
      else out[out.length - 1] += c;
      start = false;
    }
    return out;
  };
  const bad = ["=1+1", " =1+1", "\n=1+1", "\uFF1D1+1", "a;=1+1;b", 'a;"=1+1;b', "a; =1+1", "a\t=1+1", "a\n=1+1", "a;@x", "a;\uFF0B1"];
  for (const value of bad) {
    const text = toCSV([{ url: value, error: "x" }, { name: value, url: SODIUM, versions: [fab("26.4")] }]);
    for (const separator of [",", ";", "\t"]) {
      for (const cell of cells(text, separator)) {
        assert.doesNotMatch(cell, /^\s*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/, `${JSON.stringify(value)} with ${JSON.stringify(separator)}`);
      }
    }
  }
  assert.ok(toCSV([{ name: "Foo - bar; baz", url: SODIUM, versions: [fab("26.4")] }]).includes('"Foo - bar; baz"'));
});

// ---- Page ----

test("the page works from a sub-path: no asset address starts at the root", () => {
  for (const file of ["index.html", "static/app.js"]) {
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /["'`(]\/static\//, file);
  }
});

// [foreground, background, minimum contrast]. 3:1 is the floor for control
// edges and the logo; anything read as text needs 4.5:1.
const CONTRAST = [
  ["text", "bg", 4.5], ["text", "surface", 4.5], ["subtext", "bg", 4.5], ["subtext", "surface", 4.5],
  ["text", "good-tint", 4.5], ["text", "warn-tint", 4.5], ["text", "bad-tint", 4.5], ["on-accent", "mauve", 4.5], ["on-accent", "orange", 4.5],
  ["border", "bg", 3], ["border", "surface", 3], ["mauve", "surface", 3], ["orange", "surface", 3],
];

test("every palette clears WCAG AA", () => {
  const css = readFileSync(new URL("static/styles.css", import.meta.url), "utf8");
  const luminance = (hex) => [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const palettes = [...css.matchAll(/(\[data-theme="\w+"\]|:root)\s*\{([^}]*)\}/g)]
    .map(([, name, body]) => [name, Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]))])
    .filter(([, tokens]) => tokens.bg && tokens.text);
  assert.equal(palettes.length, 2, "Latte and Macchiato");
  for (const [name, tokens] of palettes) {
    for (const [fg, bg, minimum] of CONTRAST) {
      const [dark, light] = [luminance(tokens[fg]), luminance(tokens[bg])].sort((a, b) => a - b);
      const ratio = (light + 0.05) / (dark + 0.05);
      assert.ok(ratio >= minimum, `${name}: --${fg} on --${bg} is ${ratio.toFixed(2)}:1`);
    }
  }
});

// ---- Command line ----

const cli = (...args) => spawnSync(process.execPath, ["cli.js", ...args],
  { cwd: import.meta.dirname, encoding: "utf8", input: "" });

test("the command line reports failures, and its exit status says so", () => {
  const run = cli("nonsense", "--export", "csv", "--out", "-");
  assert.equal(run.status, 2);
  assert.match(run.stdout, /None of your 1 mods could be checked/);
  assert.match(run.stdout, /"nonsense","\?","","","nonsense","Not a CurseForge or Modrinth mod link"/);
});

test("the command line refuses options it cannot honour", () => {
  for (const [args, message] of [
    [[], /Paste at least one/], [["--loader", "paper", "x"], /Forge, Fabric, NeoForge or Quilt/],
    [["--force", "l", "x"], /--force l needs --loader/], [["--force", "z", "x"], /--force takes/],
    [["--export", "pdf", "x"], /--export takes/], [["--nope"], /nope/], [["--file", "missing.txt"], /missing\.txt/],
  ]) {
    const run = cli(...args);
    assert.equal(run.status, 1, args.join(" "));
    assert.match(run.stderr, message);
    assert.doesNotMatch(run.stderr, /^\s+at /m, "a stack trace reached the user");
  }
});

test("a list that was only partly checked does not exit 0", () => {
  const dir = mkdtempSync(join(tmpdir(), "whaaaam-"));
  try {
    const mock = join(dir, "mock.mjs");
    writeFileSync(mock, `globalThis.fetch = async (url) => Response.json(String(url).includes("/projects?")
      ? [{ id: "A", slug: "sodium", title: "Sodium" }] : [{ game_versions: ["26.4"], loaders: ["fabric"] }]);
      Date.now = () => 1;`);
    const run = (...args) => spawnSync(process.execPath,
      ["--import", mock, join(import.meta.dirname, "cli.js"), ...args], { cwd: dir, encoding: "utf8", input: "" });
    assert.equal(run(SODIUM).status, 0);
    assert.equal(run(SODIUM, "nonsense").status, 1);
    // The default export name never overwrites a file; a name you choose does.
    writeFileSync(join(dir, "mods-1.md"), "mine");
    assert.match(run(SODIUM, "--export", "md").stderr, /EEXIST/);
    assert.equal(readFileSync(join(dir, "mods-1.md"), "utf8"), "mine");
    assert.equal(run(SODIUM, "--export", "md", "--out", "mods-1.md").status, 0);
    assert.match(readFileSync(join(dir, "mods-1.md"), "utf8"), /Sodium/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
