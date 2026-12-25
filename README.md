# Whaaaam

**Whaaaam** tells you what Minecraft version and mod loader all your mods have in common.

Paste your CurseForge and Modrinth mod URLs, and see which Minecraft versions and loaders (Forge, Fabric, NeoForge, Quilt) your entire mod list agrees on — or, when it doesn't fully agree, what most of it shares and which mods fall outside.

![Whaaaam checking a five-mod list, shown across the four themes](docs/screenshot_themes.png)

## Features

- **Multi-Source Support** - Works with both CurseForge and Modrinth URLs, mixed freely
- **Compatibility Analysis** - Finds the versions and loaders common to the whole list, or the largest consensus with a count (`8/10`)
- **Nothing Silently Dropped** - A mod that could not be checked stays in the results with the reason, and still counts
- **Dual Interface** - Use via CLI or web browser; both give the same answer in the same words
- **Smart Filtering** - Filter results by Minecraft version or mod loader without changing the verdict
- **Export Options** - Download your mod list as Markdown or CSV
- **Four Themes** - The Catppuccin palettes: Latte, Frappé, Macchiato, Mocha
- **Nothing to Install, Nothing Sent to Us** - The page runs entirely in your browser; there is no Whaaaam server

## Quick Start

### Web page (recommended)

Open **<https://lord-zuzurnc.github.io/Whaaaam/>**, paste your mod URLs (one per
line), and click **Check compatibility**. The verdict appears first; the per-mod
table, filters and exports sit underneath it.

Modrinth mods need nothing else. CurseForge has no access without a key, so to
check CurseForge mods, request your own at
[console.curseforge.com](https://console.curseforge.com/) and enter it under
**CurseForge API key**. Without one, each CurseForge mod is listed as could not
be checked, with the reason, and still counts in the verdict.

To run the page from a copy of the repository, serve the folder with any static
web server, for example `python3 -m http.server`, and open the address it prints.

### Command line

The command line gives the same answer as the page: same checking, same verdict,
same wording. It needs [Node.js](https://nodejs.org/) 22 or newer and has no
dependencies to install.

```bash
git clone https://github.com/Lord-ZuzurNC/Whaaaam.git
cd Whaaaam

# URLs as arguments
node cli.js https://modrinth.com/mod/sodium https://modrinth.com/mod/fabric-api

# from a file, or piped in
node cli.js --file mods.txt
cat mods.txt | node cli.js

# or paste interactively: run with no arguments, blank line to finish
node cli.js
```

| Option                | What it does                                                          |
| --------------------- | --------------------------------------------------------------------- |
| `-h`, `--help`        | show every option and exit codes                                      |
| `-f`, `--file`        | read URLs from a file, one per line                                   |
| `--version 26.4`      | only show rows for that Minecraft version                             |
| `--loader fabric`     | only show rows for that loader                                        |
| `--force l\|v\|lv`    | make the loader (`l`) and/or version (`v`) filter narrow the verdict too |
| `--show-versions`     | list every version instead of a count                                 |
| `--export md\|csv`    | write the results to a file                                           |
| `--out PATH`          | where to export, or `-` for stdout                                    |

Filters narrow the table; they never change the verdict above it unless you
force them. Exit status, so it composes into scripts:

| Status | Meaning                                                                         |
| ------ | ------------------------------------------------------------------------------- |
| `0`    | the list shares a version (fully, or as a majority consensus)                   |
| `1`    | no URLs or a wrong option, or some mods were not fetched before the deadline    |
| `2`    | the list shares no version, or nothing could be checked                         |

Two settings come from the environment or from a `.env` file next to `cli.js`
(`cp .env.example .env`): `CF_API_KEY`, your CurseForge key, and `NO_COLOR`,
which turns off the coloured verdict.

## How It Works

1. **Paste URLs** - Add CurseForge or Modrinth mod page URLs
2. **Check** - Your browser asks each platform's API for version data, eight mods at a time
3. **Compare** - All mod versions are cross-referenced to find common compatibility
4. **Results** - See which Minecraft versions and loaders work with ALL your mods.
   Mods that could not be fetched are listed with the reason and still counted, so
   a green verdict always means the whole list was checked.

### Example Output

```text
All your mods are compatible with Fabric 1.20.1 & Forge 1.20.1
```

Or if there's partial compatibility:

```text
Most of your mods share: Fabric 1.20.1 (8/10)
```

## Supported Platforms

| Platform   | URL Format                                              |
| ---------- | ------------------------------------------------------- |
| CurseForge | `https://www.curseforge.com/minecraft/mc-mods/mod-name` |
| Modrinth   | `https://modrinth.com/mod/mod-name`                     |

Any page of a mod works, such as its files or gallery. Anything else is reported
as "Not a CurseForge or Modrinth mod link" rather than fetched.

**Loaders:** Forge, Fabric, NeoForge and Quilt. Others (Paper, Datapack, Legacy
Fabric…) are ignored.

**Minecraft versions:** finished releases only, such as 1.21.11 or 26.4.
Snapshots, pre-releases and release candidates are ignored.

## Your Data

| What                | Where it is kept                          | Until                      |
| ------------------- | ----------------------------------------- | -------------------------- |
| Modrinth answers    | this tab (`sessionStorage`)               | you close the tab, or 24 h |
| CurseForge answers  | nowhere: its API terms forbid storing them | -                          |
| CurseForge API key  | this browser (`localStorage`)             | you empty the field        |
| Theme               | this browser (`localStorage`)             | you clear site data        |

The key is sent only to CurseForge. See [SECURITY.md](SECURITY.md).

## Theme System

Whaaaam ships the four Catppuccin palettes; the switcher sits in the page header.

- **Latte** - Light theme
- **Frappé** - Muted dark theme
- **Macchiato** - Darker theme
- **Mocha** - Deepest dark theme (default)

| Latte                                                    | Mocha                                                   |
| -------------------------------------------------------- | ------------------------------------------------------- |
| ![Whaaaam in the Latte theme](docs/screenshot_light.png) | ![Whaaaam in the Mocha theme](docs/screenshot_dark.png) |

Your choice is saved in the browser and can be shared via URL (e.g., `?theme=latte`).

### For Developers

The theme system is built with:
- **CSS custom properties** - one `[data-theme]` block per palette in `static/styles.css`
- **Catppuccin Colors** - all 4 palettes, mapped to semantic roles rather than raw swatches
- **ThemeManager API** - JavaScript module for programmatic theme control
- **URL Parameters** - Share themes via `?theme=<name>` in the URL

To customize or extend themes, see the [Development](#development) section below.

## Development

### Tests

```bash
npm test
```

The suite makes no network request and needs no API key. CI runs it on Node 22
and 24.

### Code

- `static/core.js` - links, API calls, verdict and exports. The page and the
  command line both import it, so they cannot disagree
- `static/app.js` - the page: rendering, filters, theme
- `cli.js` - the command line

The page is published by GitHub Pages straight from `main`, with no build step.

### Frontend

`static/styles.css` is authored by hand and served as-is. There is no build step,
no bundler and no CSS framework — edit the file and reload.

The design system it implements (tokens, type scale, components, named rules) is
documented in [DESIGN.md](DESIGN.md).

### Theme System Architecture

**Tokens** (`static/styles.css`, section 1):
- One `[data-theme="..."]` block per palette: latte, frappe, macchiato, mocha
- Each defines the same 18 semantic properties — `--bg`, `--surface`, `--line`,
  `--border`, `--text`, `--subtext`, `--accent`, `--on-accent`, the verdict
  statuses, and so on
- Components read tokens; they never hard-code a colour
- A Mocha-valued `:root` fallback sits **above** the theme blocks, because
  `:root` and `[data-theme="x"]` share specificity and source order decides

**JavaScript**:
- `static/theme-init.js` runs in `<head>` and sets the theme before first paint,
  so a Latte user never sees a dark flash
- `static/app.js` holds the `ThemeManager` module, with the public API
  `setTheme(name)`, `getTheme()`, `initTheme()`
- It handles localStorage persistence and URL parameter sync
- Priority: URL param > localStorage > default ("mocha")

**HTML** (`index.html`):
- Theme attribute on `<html data-theme="...">` — the only theme signal
- Circular theme switcher as an ARIA `radiogroup` with roving tabindex
- Keyboard navigation: arrow keys, Home and End

### Accessibility

Every foreground/background pair is verified against WCAG AA in all four palettes.
Latte is the strict one — its accents are mid-lightness, so a colour that passes on
Mocha can fail there. The page has a single live region (`#sr-announce`), a
`prefers-reduced-motion` path, and a `forced-colors` path.

## Roadmap

- [ ] Shareable result link that encodes the URL list in the link itself

## Contributing

We welcome contributions! Please see [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines.

## Security

For security vulnerabilities, please see [SECURITY.md](SECURITY.md).

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- [Mojang Studios](https://www.minecraft.net/) and [Microsoft](https://www.microsoft.com/) for Minecraft, the game all of this exists for.
- [CurseForge](https://www.curseforge.com/) and [Modrinth](https://modrinth.com/) for hosting the mod libraries and for the API access that makes checking them possible.
- [Catppuccin](https://catppuccin.com/) for the Latte, Frappé, Macchiato and Mocha palettes behind the four themes.

Whaaaam is not an official Minecraft product and is not approved by or associated with Mojang or Microsoft.

---

Made with AI by [Lord_ZuzurNC](https://github.com/Lord-ZuzurNC)
