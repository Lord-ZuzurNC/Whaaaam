#!/usr/bin/env node
// The command line. Same checking, same verdict, same exports as the page:
// all of it comes from static/core.js.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

import {
  checkUrls, computeCompatibility, LOADERS, normalizeLoader, toCSV, toMarkdown, wasChecked,
} from "./static/core.js";

const HELP = `Find the Minecraft version and loader your whole mod list has in common.

usage: node cli.js [options] [URL ...]

  URLs are read from the arguments, else --file, else a pipe. With none of
  those, it asks you to paste them, one per line; an empty line checks.

options:
  -h, --help          show this help
  -f, --file PATH     read URLs from a file, one per line
  --version VERSION   only show rows for this Minecraft version, e.g. 26.4
  --loader LOADER     only show rows for Forge, Fabric, NeoForge or Quilt
  --force l|v|lv      make the --loader (l) and/or --version (v) filter narrow
                      the verdict too; every mod still counts toward the total
  --show-versions     list every version instead of a count (implied by a filter)
  --export md|csv     write the results as Markdown or CSV
  --out PATH          export destination, or - for stdout
                      (default: mods-<timestamp>.md or .csv here)

exit status:
  0  the list shares a version (fully, or as a majority consensus)
  1  no URLs or a wrong option, or some mods could not be checked
  2  the list shares no version, or nothing could be checked

environment (also read from a .env file next to this one):
  CF_API_KEY  your CurseForge API key; only needed to check CurseForge mods
  NO_COLOR    any value turns off the coloured verdict`;

const OPTIONS = {
  help: { type: "boolean", short: "h" },
  file: { type: "string", short: "f" },
  version: { type: "string" },
  loader: { type: "string" },
  force: { type: "string", default: "" },
  "show-versions": { type: "boolean" },
  export: { type: "string" },
  out: { type: "string" },
};

const COLOURS = { good: "\x1b[1;32m", warning: "\x1b[1;33m", bad: "\x1b[1;31m" };

const lines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);

async function readUrls(args, file) {
  if (args.length) return args;
  if (file) return lines(readFileSync(file, "utf8"));
  if (!process.stdin.isTTY) return lines(readFileSync(0, "utf8"));

  console.log("Paste your CurseForge and Modrinth mod URLs, one per line.");
  console.log("Press Enter on an empty line to check them.");
  const urls = [];
  const input = createInterface({ input: process.stdin });
  for await (const line of input) {
    if (!line.trim()) break;
    urls.push(line.trim());
  }
  input.close();
  return urls;
}

async function main() {
  const { values: options, positionals } = parseArgs({ options: OPTIONS, allowPositionals: true });
  if (options.help) {
    console.log(HELP);
    return 0;
  }

  const { version = "", force } = options;
  const loader = options.loader ? normalizeLoader(options.loader) : "";
  if (loader === null) throw new Error(`--loader takes ${LOADERS.slice(0, -1).join(", ")} or ${LOADERS.at(-1)}`);
  if (!["", "l", "v", "lv", "vl"].includes(force)) throw new Error("--force takes l, v or lv");
  if (force.includes("l") && !loader) throw new Error("--force l needs --loader to say which loader");
  if (force.includes("v") && !version) throw new Error("--force v needs --version to say which version");
  if (options.export && !["md", "csv"].includes(options.export)) throw new Error("--export takes md or csv");

  const urls = await readUrls(positionals, options.file);
  if (!urls.length) throw new Error("Paste at least one CurseForge or Modrinth URL to check.");

  try {
    process.loadEnvFile(join(import.meta.dirname, ".env"));
  } catch { /* no .env: the environment alone decides */ }

  console.error(`Checking ${urls.length} ${urls.length === 1 ? "mod" : "mods"}…`);
  const rows = await checkUrls(urls, { apiKey: process.env.CF_API_KEY?.trim() });
  const checked = rows.filter(wasChecked);
  const unchecked = rows.filter((mod) => !wasChecked(mod));
  const timedOut = unchecked.filter((mod) => mod.timed_out).length;

  const onlyVersion = force.includes("v") ? version : "";
  const onlyLoader = force.includes("l") ? loader : "";
  const verdict = computeCompatibility(checked, unchecked.length, timedOut, onlyVersion, onlyLoader);
  const colour = process.stdout.isTTY && !process.env.NO_COLOR;
  console.log(`\n${colour ? `${COLOURS[verdict.type]}${verdict.text}\x1b[0m` : verdict.text}`);
  if (force) {
    const label = [onlyLoader, onlyVersion].filter(Boolean).join(" ");
    console.log(`The verdict counts only ${label}, because of --force ${force}.`);
  }

  const filtered = Boolean(version || loader);
  const shown = checked
    .map((mod) => ({
      name: mod.name,
      outside: verdict.keys.length && !mod.versions.some((pair) => verdict.keys.includes(pair.join("|"))),
      versions: mod.versions.filter(([v, l]) => (!version || v === version) && (!loader || l === loader)),
    }))
    .filter((mod) => mod.versions.length);
  if (shown.length) console.log();
  for (const { name, outside, versions } of shown) {
    const count = `${versions.length} ${versions.length === 1 ? "version" : "versions"}`;
    console.log(`${name}${outside ? ` (not on ${verdict.headline})` : ""}: ${count}`);
    if (filtered || options["show-versions"]) {
      for (const [v, l] of versions) console.log(`  ${v} → ${l}`);
    }
  }
  if (filtered && shown.length < checked.length) {
    console.log(`\nShowing ${shown.length} of ${checked.length} checked mods.`);
  }

  if (unchecked.length) {
    console.log("\nCould not be checked");
    for (const mod of unchecked) {
      console.log(`  ${mod.name || mod.url}: ${mod.error || "No versions listed for this mod"}`);
    }
  }

  if (options.export) {
    const text = options.export === "csv" ? toCSV(rows) : toMarkdown(rows);
    if (options.out === "-") process.stdout.write(text);
    else {
      const path = options.out || `mods-${Date.now()}.${options.export}`;
      // wx: a name you did not choose never overwrites a file.
      writeFileSync(path, text, { flag: options.out ? "w" : "wx" });
      console.log(`\nWrote ${path}`);
    }
  }

  if (verdict.type === "bad") return 2;
  return unchecked.length ? 1 : 0;
}

try {
  process.exitCode = await main();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
