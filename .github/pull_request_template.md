## What this changes

<!-- One or two sentences. Link the issue: "Fixes #123". -->

## How it was checked

- [ ] `npm test` passes
- [ ] Checked a list mixing a working mod, an unreachable mod and a junk URL: failures show as rows and count in the verdict
- [ ] UI change: checked all four themes (Latte, Frappé, Macchiato, Mocha) and 320px width

## Invariants

- [ ] Logic shared by the page and the command line stays in `static/core.js`
- [ ] Nothing from CurseForge is stored or cached
- [ ] No third-party string (mod name, version) is put into HTML without escaping
- [ ] User-facing wording keeps the project vocabulary ("check", "URL", "could not be checked")
