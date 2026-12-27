import { checkUrls, computeCompatibility, storageCache, toCSV, toMarkdown, wasChecked } from "./core.js";

// ---- Appearance ----
// theme-init.js has already set data-theme and data-accent, from the address
// (?theme=, ?accent=) or else localStorage.
const look = document.documentElement.dataset;
const isDarkTheme = () => look.theme !== "latte";
const themeToggle = document.getElementById("theme-toggle");

// The marks that ship as two files, one per theme.
function showTheme() {
  const dark = isDarkTheme();
  themeToggle.setAttribute("aria-label", dark ? "Use the light theme" : "Use the dark theme");
  document.querySelectorAll("img[data-mark]").forEach((img) => {
    img.src = `static/${img.dataset.mark}${dark ? "_dark" : ""}.svg`;
  });
}

function choose(name, value) {
  look[name] = value;
  try {
    localStorage.setItem(name, value);
  } catch { /* blocked storage: the choice lasts until the page closes */ }
  // A shared ?theme= or ?accent= link would undo the choice on the next reload.
  const url = new URL(location);
  url.searchParams.delete(name);
  history.replaceState({}, "", url);
}

themeToggle.onclick = () => {
  choose("theme", isDarkTheme() ? "latte" : "macchiato");
  showTheme();
};
document.querySelectorAll('[name="accent"]').forEach((radio) => {
  radio.checked = radio.value === look.accent;
  radio.onchange = () => choose("accent", radio.value);
});
showTheme();

// ---- Status line (validation + request failures) ----
const statusEl = document.getElementById("form-status");
const announceEl = document.getElementById("sr-announce");

// The only thing that speaks. Callers send one finished sentence; nothing here
// is on a timer, so nothing interrupts itself.
function announce(message) {
  announceEl.textContent = message;
}

function setStatus(message, tone) {
  statusEl.textContent = message || "";
  statusEl.hidden = !message;
  statusEl.dataset.tone = tone || "";
}

// ---- Verdict banner ----
function renderCompatibilityBanner(container, compatibility) {
  const div = document.createElement("div");
  div.className = `compatibility-summary ${compatibility.type}`;
  // Focusable so a finished check can send focus here: that scrolls the answer
  // into view and reads it out in one move, with no live region to duplicate it.
  div.tabIndex = -1;

  // The version+loader is set at display scale inside the sentence rather than
  // repeated above it, so the wording PRODUCT.md records stays exactly as shipped.
  // Built from text nodes — never innerHTML; these strings come from provider APIs.
  const figure = compatibility.headline;
  const at = figure ? compatibility.text.indexOf(figure) : -1;
  if (at === -1) {
    div.textContent = compatibility.text;
  } else {
    const strong = document.createElement("strong");
    strong.className = "verdict-figure";
    strong.textContent = figure;
    div.append(
      document.createTextNode(compatibility.text.slice(0, at)),
      strong,
      document.createTextNode(compatibility.text.slice(at + figure.length))
    );
  }
  container.appendChild(div);
  return div;
}

// ---- Page parts and progress ----
const cancelBtn = document.getElementById("cancel-check");
const resultsEl = document.getElementById("results");
const filterBlock = document.getElementById("filter-block");
// The table lives below the filters, the verdict above them.
const tableEl = document.getElementById("result-table");
const outsideToggle = document.getElementById("filter-outside");
const outsideField = document.getElementById("outside-field");
const outsideLabel = document.querySelector('label[for="filter-outside"]');
const forceVersion = document.getElementById("force-version");
const forceLoader = document.getElementById("force-loader");

// How many URLs the user actually submitted, so a silent dedupe can be explained.
let submittedCount = 0;
const analyzeBtn = document.getElementById("analyze-btn");
let heartbeat = null;

// The old answer stays visible but faded and out of reach: it belongs to the
// previous list, and a check is usually too short to be worth covering the page.
function setBusy(busy) {
  analyzeBtn.disabled = busy;
  cancelBtn.hidden = !busy;
  [resultsEl, filterBlock, tableEl].forEach((el) => { el.inert = busy; });
}

function showLoading(count) {
  const noun = count === 1 ? "mod" : "mods";
  setBusy(true);
  analyzeBtn.textContent = `Checking ${count} ${noun}…`;
  cancelBtn.focus(); // the button that had focus is now disabled
  announce(`Checking ${count} ${noun}…`);
  heartbeat = setInterval(() => announce(`Still checking your ${noun}…`), 20000);
}

function hideLoading(focusTarget) {
  clearInterval(heartbeat);
  setBusy(false);
  analyzeBtn.textContent = "Check compatibility";
  // The answer earns focus, not the button that asked for it: focusing the
  // verdict scrolls it into view and reads it out. Falls back to the button
  // when there is no answer.
  (focusTarget || analyzeBtn).focus();
}

function fillSelect(select, values, selected) {
  select.replaceChildren(select.options[0]); // "All versions" or "All loaders"
  values.forEach((v) => select.add(new Option(v, v, false, v === selected)));
}

// The mark on a row that could not be checked: a drawn alert, in the row's
// status colour via currentColor. Decorative — the visually-hidden sentence
// beside it is what a screen reader hears.
function uncheckedMark() {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "unchecked-mark");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const shapes = [
    ["circle", { cx: 10, cy: 10, r: 8.25, fill: "none", stroke: "currentColor", "stroke-width": 1.75 }],
    ["line", { x1: 10, y1: 5.75, x2: 10, y2: 11, stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" }],
    ["circle", { cx: 10, cy: 14.25, r: 1.15, fill: "currentColor" }],
  ];
  shapes.forEach(([tag, attrs]) => {
    const el = document.createElementNS(NS, tag);
    Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
    svg.appendChild(el);
  });
  return svg;
}

// A URL with a line-break opportunity after each "/" and ".", built from text
// nodes and <wbr> — the string is user input and never goes through innerHTML.
// Breaking after "." too keeps the longest piece ("https://") near the width of
// an ordinary word, so the URL cannot widen the column past the versions cell.
function appendBreakableURL(cell, url) {
  url.split(/(?<=[/.])/).forEach((part, i) => {
    if (i) cell.appendChild(document.createElement("wbr"));
    cell.appendChild(document.createTextNode(part));
  });
}

// ---- Rendering ----
function renderTable(results) {
  // renderTable rebuilds the table from scratch, which silently collapsed every
  // open version list on any filter change. Remember what was open first.
  const wasOpen = new Set(
    [...tableEl.querySelectorAll("details[open]")].map((d) => d.dataset.mod)
  );
  resultsEl.replaceChildren();
  tableEl.replaceChildren();

  const versionSelect = document.getElementById("filter-version");
  const loaderSelect = document.getElementById("filter-loader");
  const selectedVersion = versionSelect.value;
  const selectedLoader = loaderSelect.value;

  const checked = results.filter(wasChecked);
  const unchecked = results.filter((mod) => !wasChecked(mod));

  // The verdict answers for the whole submitted list, so it is computed before
  // any filtering. Filters narrow the table below it, never the answer above it,
  // unless the user ticks Force next to one: then that filter narrows every
  // mod's versions for the verdict too, and every mod still counts.
  const forcedVersion = forceVersion.checked ? selectedVersion : "";
  const forcedLoader = forceLoader.checked ? selectedLoader : "";
  const forced = Boolean(forcedVersion || forcedLoader);
  const timedOut = unchecked.filter((mod) => mod.timed_out).length;
  const verdict = computeCompatibility(
    checked, unchecked.length, timedOut, forcedVersion, forcedLoader
  );
  const banner = renderCompatibilityBanner(resultsEl, verdict);

  // The mods that break the consensus are the answer's fine print, and the
  // product promises they are visible rather than implied. `verdict.keys` is
  // the same intersection the sentence names, so the marks cannot disagree
  // with the verdict above them.
  const consensus = new Set(verdict.keys || []);
  const isOutside = (mod) =>
    consensus.size > 0 &&
    !(mod.versions || []).some(([v, l]) =>
      consensus.has(`${v}|${l}`)
    );
  const outsideMods = checked.filter(isOutside);

  // The toggle only exists when it would do something.
  outsideField.hidden = outsideMods.length === 0;
  if (outsideMods.length === 0) {
    outsideToggle.checked = false;
  } else {
    outsideLabel.textContent = `Only the ${outsideMods.length} outside ${verdict.headline}`;
  }

  // Nothing to filter or export until there is a result. Four dead controls on
  // the first screen are four decisions the user cannot make yet.
  filterBlock.hidden = !results.length;

  // Filter options come from every checked mod, not from the current selection,
  // so narrowing one filter can never strand the other.
  const allVersions = new Set();
  const allLoaders = new Set();
  checked.forEach((mod) =>
    mod.versions.forEach(([v, l]) => {
      allVersions.add(v);
      allLoaders.add(l);
    })
  );
  fillSelect(
    versionSelect,
    [...allVersions].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })),
    selectedVersion
  );
  fillSelect(loaderSelect, [...allLoaders].sort(), selectedLoader);

  const pool = outsideToggle.checked ? outsideMods : checked;
  const rows = pool
    .map((mod) => ({
      ...mod,
      outside: isOutside(mod),
      versions: mod.versions.filter(
        ([v, l]) =>
          (!selectedVersion || v === selectedVersion) &&
          (!selectedLoader || l === selectedLoader)
      ),
    }))
    .filter((mod) => mod.versions.length > 0);

  const isFiltered = Boolean(selectedVersion || selectedLoader || outsideToggle.checked);
  const merged = results.length ? Math.max(0, submittedCount - results.length) : 0;
  const notes = [];
  if (forced) {
    const label = [forcedLoader, forcedVersion].filter(Boolean).join(" ");
    notes.push(`The verdict counts only ${label}, because Force is ticked.`);
  }
  if (isFiltered && rows.length !== checked.length) {
    // "checked mods" is the honest denominator: mods that could not be checked
    // are appended below regardless of the filter, so counting them here made
    // the number above the table disagree with the rows in it.
    notes.push(`Showing ${rows.length} of ${checked.length} checked mods.`);
    if (unchecked.length) {
      notes.push(
        `${unchecked.length} that could not be checked ${
          unchecked.length === 1 ? "is" : "are"
        } always listed.`
      );
    }
  }
  if (merged > 0) {
    // A 60-line paste that renders 57 rows used to explain nothing.
    notes.push(
      `${merged} duplicate ${merged === 1 ? "URL was" : "URLs were"} merged.`
    );
  }
  if (notes.length) {
    const caption = document.createElement("p");
    caption.className = "filter-note";
    caption.textContent = notes.join(" ");
    tableEl.appendChild(caption);
  }

  if (!rows.length && !unchecked.length) {
    const empty = document.createElement("p");
    empty.className = "table-empty";
    empty.textContent = isFiltered
      ? "No mods match these filters. Clear them to see every mod."
      : "No mods to show.";
    tableEl.appendChild(empty);
    return { verdict, banner, shown: 0, checked: checked.length, forced };
  }

  const scroller = document.createElement("div");
  scroller.className = "table-scroll";
  scroller.tabIndex = 0;
  scroller.setAttribute("role", "region");
  scroller.setAttribute("aria-label", "Mod compatibility results");

  const table = document.createElement("table");
  const thead = document.createElement("thead");
  thead.innerHTML =
    '<tr><th scope="col" class="col-source">Source</th>' +
    '<th scope="col" class="col-name">Mod Name</th>' +
    '<th scope="col">Versions / Loaders</th></tr>';
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  const isDark = isDarkTheme();

  rows.forEach((mod) => {
    const row = document.createElement("tr");

    const providerCell = document.createElement("td");
    providerCell.className = "col-source";
    if (mod.provider === "curseforge" || mod.provider === "modrinth") {
      const img = document.createElement("img");
      img.className = "provider-logo";
      img.width = 20;
      img.height = 20;
      const cf = mod.provider === "curseforge";
      img.dataset.mark = cf ? "cf" : "mr";
      img.src = `static/${cf ? "cf" : "mr"}${isDark ? "_dark" : ""}.svg`;
      img.alt = cf ? "CurseForge" : "Modrinth";
      providerCell.appendChild(img);
    } else {
      providerCell.textContent = "?";
    }

    const nameCell = document.createElement("td");
    nameCell.className = "col-name";
    if (mod.url) {
      const a = document.createElement("a");
      a.href = mod.url;
      a.textContent = mod.name || "Unknown";
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      nameCell.appendChild(a);
    } else {
      nameCell.textContent = mod.name || "Unknown";
    }
    if (mod.outside) {
      const note = document.createElement("span");
      note.className = "outside-note";
      // Words first, colour second — and it names what is missing, not just that
      // something is.
      note.textContent = `Not on ${verdict.headline}`;
      nameCell.appendChild(note);
    }

    // <details> carries its own expanded state, keyboard handling and
    // aria-expanded, so none of that is reimplemented here.
    const versionsCell = document.createElement("td");
    const details = document.createElement("details");
    details.dataset.mod = `${mod.provider || "?"}|${mod.slug || mod.id || mod.url}`;
    details.open = wasOpen.has(details.dataset.mod);
    const summary = document.createElement("summary");
    const list = document.createElement("ul");
    list.className = "version-list";

    mod.versions.forEach(([v, l]) => {
      const li = document.createElement("li");
      li.textContent = `${v} → ${l}`;
      list.appendChild(li);
    });

    const count = mod.versions.length;
    summary.textContent = `${count} ${count === 1 ? "version" : "versions"}`;
    details.append(summary, list);
    versionsCell.appendChild(details);

    row.append(providerCell, nameCell, versionsCell);
    tbody.appendChild(row);
  });

  // Mods we could not resolve stay in the table, named and explained.
  unchecked.forEach((mod) => {
    const row = document.createElement("tr");
    row.className = "row-unchecked";

    const providerCell = document.createElement("td");
    providerCell.className = "col-source";
    const spoken = document.createElement("span");
    spoken.className = "visually-hidden";
    spoken.textContent = "Could not be checked";
    providerCell.append(uncheckedMark(), spoken);

    const nameCell = document.createElement("td");
    nameCell.className = "col-name";
    if (mod.name) {
      nameCell.textContent = mod.name;
    } else if (mod.url) {
      nameCell.classList.add("cell-url");
      appendBreakableURL(nameCell, mod.url);
    } else {
      nameCell.textContent = "Unknown mod";
    }

    const reasonCell = document.createElement("td");
    reasonCell.className = "cell-reason";
    reasonCell.textContent = mod.error || "No versions listed for this mod";

    row.append(providerCell, nameCell, reasonCell);
    tbody.appendChild(row);
  });

  table.appendChild(tbody);
  scroller.appendChild(table);
  tableEl.appendChild(scroller);

  return { verdict, banner, shown: rows.length, checked: checked.length, forced };
}

// ---- Main ----
let lastResults = [];
let inFlight = null;

// Emptied by the browser when the tab closes. Holds Modrinth answers only.
let cache = null;
try {
  cache = storageCache(sessionStorage);
} catch {
  // Blocked storage: every check asks Modrinth again.
}

// ---- CurseForge key ----
const KEY_STORAGE = "curseforge-key";
const keyField = document.getElementById("cf-key");
const keyToggle = document.getElementById("key-toggle");
const keyPanel = document.getElementById("key-panel");

function showKeyPanel(open) {
  keyPanel.hidden = !open;
  keyToggle.setAttribute("aria-expanded", open);
  keyToggle.querySelector("span").textContent =
    keyField.value.trim() ? "CurseForge key added" : "Add CurseForge key";
}

try {
  keyField.value = localStorage.getItem(KEY_STORAGE) ?? "";
} catch {
  // Blocked storage: the key works until the page is closed.
}
showKeyPanel(false);

keyToggle.onclick = () => {
  showKeyPanel(keyPanel.hidden);
  if (!keyPanel.hidden) keyField.focus();
};
// Saved on every edit: emptying the field must remove the key at once, even if
// the page is closed right after.
keyField.oninput = () => {
  const key = keyField.value.trim();
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key);
    else localStorage.removeItem(KEY_STORAGE);
  } catch { /* as above */ }
  showKeyPanel(!keyPanel.hidden);
};
// Another tab saved or removed the key. A null event.key means all was cleared.
window.addEventListener("storage", (event) => {
  if (event.key !== KEY_STORAGE && event.key !== null) return;
  keyField.value = event.newValue ?? "";
  showKeyPanel(!keyPanel.hidden);
});
// Enter and Escape both just close: the field is already saved.
keyPanel.onkeydown = (event) => {
  if (event.key !== "Enter" && event.key !== "Escape") return;
  if (event.target !== keyField) return;
  event.preventDefault(); // or the same Enter would press the button again
  showKeyPanel(false);
  keyToggle.focus();
};

function cancelCheck() {
  if (inFlight) inFlight.abort();
}

cancelBtn.onclick = cancelCheck;

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") cancelCheck();
});

const urlsField = document.getElementById("mod-urls");

// Paste, then submit without leaving the keyboard.
urlsField.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !analyzeBtn.disabled) {
    event.preventDefault();
    analyzeBtn.click();
  }
});

analyzeBtn.onclick = async () => {
  const urls = document
    .getElementById("mod-urls")
    .value.split("\n")
    .map((u) => u.trim())
    .filter((u) => u);

  if (!urls.length) {
    setStatus("Paste at least one CurseForge or Modrinth URL to check.", "error");
    document.getElementById("mod-urls").focus();
    return;
  }

  setStatus("");
  showLoading(urls.length);
  const controller = new AbortController();
  inFlight = controller;
  let focusAfter = null;
  try {
    lastResults = await checkUrls(urls, {
      apiKey: keyField.value.trim(),
      cache,
      signal: controller.signal,
    });
    submittedCount = urls.length;
    // No announce() here: focus moves to the banner, which reads it out once.
    // Doing both spoke every verdict twice.
    focusAfter = renderTable(lastResults).banner;
  } catch (err) {
    // The previous run's verdict, table and exports must not survive a failed
    // re-check: they are the answer to a different question, and the loudest
    // thing on the page would otherwise be stale data presented as current.
    lastResults = [];
    resultsEl.replaceChildren();
    tableEl.replaceChildren();
    filterBlock.hidden = true;

    const message = controller.signal.aborted
      ? "Check cancelled. Nothing was changed."
      : "Could not check your mods. Try again in a moment.";
    if (!controller.signal.aborted) console.error(err);
    setStatus(message, "error");
    announce(message);
  } finally {
    inFlight = null;
    hideLoading(focusAfter);
  }
};

function applyFilters() {
  const { shown, checked, verdict, forced } = renderTable(lastResults);
  // A forced filter changes the answer, so the answer is what gets said.
  const count = `Showing ${shown} of ${checked} checked mods.`;
  announce(forced ? `${verdict.text}. ${count}` : count);
}

document.getElementById("filter-version").onchange = applyFilters;
document.getElementById("filter-loader").onchange = applyFilters;
outsideToggle.onchange = applyFilters;
forceVersion.onchange = applyFilters;
forceLoader.onchange = applyFilters;

document.getElementById("export-md").onclick = () => download(toMarkdown(lastResults), "text/markdown", "md");
document.getElementById("export-csv").onclick = () => download(toCSV(lastResults), "text/csv", "csv");

// ---- Export helpers ----
// A readable local timestamp: four exports in a row used to produce four epoch
// filenames that sorted correctly and meant nothing.
function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(
    d.getHours()
  )}${pad(d.getMinutes())}`;
}

function download(text, type, extension) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `mods-${stamp()}.${extension}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
