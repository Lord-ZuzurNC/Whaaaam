import { checkUrls, computeCompatibility, storageCache, toCSV, toMarkdown, wasChecked } from "./core.js";

// The rendered theme is whatever [data-theme] says. Nothing else tracks it.
function isDarkTheme() {
  return document.documentElement.getAttribute("data-theme") !== "latte";
}

// ---- Theme Management Module ----
const ThemeManager = (() => {
  const VALID_THEMES = ["latte", "frappe", "macchiato", "mocha"];
  const DEFAULT_THEME = "mocha";
  const STORAGE_KEY = "theme";

  let currentThemeIndex = 0;
  let themeSwitcher = null;
  let themeOptions = null;
  let themeIndicator = null;

  // Check if localStorage is available
  function isLocalStorageAvailable() {
    try {
      const test = "__localStorage_test__";
      localStorage.setItem(test, test);
      localStorage.removeItem(test);
      return true;
    } catch (e) {
      return false;
    }
  }

  // Validate theme name
  function isValidTheme(themeName) {
    return VALID_THEMES.includes(themeName);
  }

  // Get theme from URL parameter
  function getThemeFromURL() {
    const params = new URLSearchParams(window.location.search);
    const urlTheme = params.get("theme");
    return isValidTheme(urlTheme) ? urlTheme : null;
  }

  // Update URL parameter without page reload
  function updateURLParameter(themeName) {
    const url = new URL(window.location);
    url.searchParams.set("theme", themeName);
    window.history.replaceState({}, "", url);
  }

  // Get current theme from URL > localStorage > default
  function getTheme() {
    // URL parameter takes precedence
    const urlTheme = getThemeFromURL();
    if (urlTheme) {
      return urlTheme;
    }

    // Fall back to localStorage
    if (!isLocalStorageAvailable()) {
      return DEFAULT_THEME;
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    return isValidTheme(saved) ? saved : DEFAULT_THEME;
  }

  // Set theme and update UI
  function setTheme(themeName) {
    // Validate theme name
    if (!isValidTheme(themeName)) {
      console.warn(`Invalid theme "${themeName}". Falling back to "${DEFAULT_THEME}".`);
      themeName = DEFAULT_THEME;
    }

    // Update DOM
    document.documentElement.setAttribute("data-theme", themeName);

    // Persist to localStorage if available
    if (isLocalStorageAvailable()) {
      localStorage.setItem(STORAGE_KEY, themeName);
    }

    // Update URL parameter without page reload
    updateURLParameter(themeName);

    // Update UI elements if initialized
    if (themeOptions && themeIndicator) {
      updateUIState(themeName);
    }

    // Update dynamic elements
    updateThemedImages();
  }

  // Update UI state (active states and indicator position)
  function updateUIState(themeName) {
    themeOptions.forEach((option, index) => {
      const isActive = option.dataset.theme === themeName;
      option.setAttribute("aria-checked", isActive);
      // Roving tabindex: only the checked radio is tabbable, which is what lets
      // the focus ring land on a swatch instead of on the group.
      option.tabIndex = isActive ? 0 : -1;
      if (isActive) {
        currentThemeIndex = index;
      }
    });
    updateIndicatorPosition();
  }

  // Move the sliding indicator
  function updateIndicatorPosition() {
    if (!themeSwitcher || !themeIndicator || !themeOptions[currentThemeIndex]) {
      return;
    }
    const activeOption = themeOptions[currentThemeIndex];
    const containerRect = themeSwitcher.getBoundingClientRect();
    const optionRect = activeOption.getBoundingClientRect();
    const offsetX = optionRect.left - containerRect.left;
    themeIndicator.style.transform = `translateX(${offsetX}px)`;
  }

  // Swap the marks that ship as two files. Done here rather than with the CSS
  // `content:` trick, which Firefox does not apply to <img>.
  function updateThemedImages() {
    const dark = isDarkTheme();
    document.querySelectorAll(".provider-logo").forEach((img) => {
      if (img.alt === "CurseForge") {
        img.src = dark ? "static/cf_dark.svg" : "static/cf.svg";
      } else if (img.alt === "Modrinth") {
        img.src = dark ? "static/mr_dark.svg" : "static/mr.svg";
      }
    });
    document.querySelectorAll(".github-icon").forEach((img) => {
      img.src = dark ? "static/github_dark.svg" : "static/github.svg";
    });
  }

  // Initialize theme system and event listeners
  function initTheme() {
    // Get DOM elements
    themeSwitcher = document.querySelector(".theme-switcher");
    themeOptions = document.querySelectorAll(".theme-option");
    themeIndicator = document.querySelector(".theme-indicator");

    // Apply saved or default theme
    const savedTheme = getTheme();
    setTheme(savedTheme);

    // Setup event listeners only if elements exist
    if (!themeSwitcher || !themeOptions.length || !themeIndicator) {
      console.warn("Theme switcher elements not found. Theme switching disabled.");
      return;
    }

    // Click handlers
    themeOptions.forEach((option) => {
      option.addEventListener("click", () => {
        const theme = option.dataset.theme;
        if (theme) {
          setTheme(theme);
        }
      });
    });

    // Keyboard navigation
    themeSwitcher.addEventListener("keydown", (e) => {
      let next = null;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        next = (currentThemeIndex + 1) % VALID_THEMES.length;
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        next = (currentThemeIndex - 1 + VALID_THEMES.length) % VALID_THEMES.length;
      } else if (e.key === "Home") {
        next = 0;
      } else if (e.key === "End") {
        next = VALID_THEMES.length - 1;
      }
      if (next === null) return;
      e.preventDefault();
      currentThemeIndex = next;
      setTheme(VALID_THEMES[currentThemeIndex]);
      themeOptions[currentThemeIndex].focus();
    });

    // Update indicator on window resize. Coalesced into one frame so a drag
    // resize does not read layout on every event.
    let resizeFrame = null;
    window.addEventListener("resize", () => {
      if (resizeFrame) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        updateIndicatorPosition();
      });
    });
  }

  // Public API
  return {
    setTheme,
    getTheme,
    initTheme,
  };
})();

// Initialize theme on DOM load
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", ThemeManager.initTheme);
} else {
  // DOM already loaded
  ThemeManager.initTheme();
}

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

// ---- Loading overlay ----
const loadingOverlay = document.getElementById("loading-overlay");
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
let loadingInterval;

let heartbeat = null;

function showLoading(count) {
  // showModal() supplies the focus trap, the Escape handling and the top layer
  // that a hand-rolled scrim never had: Tab used to walk into the footer links
  // behind an opaque overlay, and filters stayed operable against stale results.
  loadingOverlay.showModal();
  analyzeBtn.disabled = true;
  const noun = count === 1 ? "mod" : "mods";
  announce(`Checking ${count} ${noun}…`);

  // How many is the one reassuring fact during the wait, so it is on screen and
  // not only in the live region.
  loadingOverlay.querySelector(".loading-label").textContent = `Checking ${count} ${noun}`;
  const loadingDots = loadingOverlay.querySelector(".loading-dots");
  loadingDots.textContent = "";
  let dots = 0;
  loadingInterval = setInterval(() => {
    dots = (dots + 1) % 4;
    loadingDots.textContent = ".".repeat(dots);
  }, 500);

  // The dots are aria-hidden because their text is on a timer, which left a
  // screen reader with silence for the whole check. One heartbeat, not a stream.
  heartbeat = setInterval(() => announce(`Still checking your ${noun}…`), 20000);
}

function hideLoading(focusTarget) {
  if (loadingOverlay.open) loadingOverlay.close();
  analyzeBtn.disabled = false;
  // The answer earns focus, not the button that asked for it: focusing the
  // verdict scrolls it into view and reads it out, which is what a user who
  // just waited actually wants. Falls back to the button when there is no answer.
  (focusTarget || analyzeBtn).focus();
  clearInterval(loadingInterval);
  clearInterval(heartbeat);
  loadingInterval = null;
  heartbeat = null;
}

function fillSelect(select, values, selected) {
  select.replaceChildren(new Option("All", ""));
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
    [...allVersions].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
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
      ? 'No mods match this filter. Set it back to "All" to see every mod.'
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
try {
  keyField.value = localStorage.getItem(KEY_STORAGE) ?? "";
} catch {
  // Blocked storage: the key works until the page is closed.
}
keyField.addEventListener("change", () => {
  const key = keyField.value.trim();
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key);
    else localStorage.removeItem(KEY_STORAGE);
  } catch { /* as above */ }
});

function cancelCheck() {
  if (inFlight) inFlight.abort();
}

cancelBtn.onclick = cancelCheck;

// Escape fires the dialog's own cancel event. Abort the request rather than
// letting the dialog close out from under an in-flight check; the finally
// branch closes it once the abort lands.
loadingOverlay.addEventListener("cancel", (event) => {
  event.preventDefault();
  cancelCheck();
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
