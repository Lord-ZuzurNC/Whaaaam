# Security Policy

## Supported Versions

Only the latest version on `main`, which is what the public page serves. The
command line needs Node.js 22 or newer.

## Where your data goes

Whaaaam has no server. The page runs in your browser and talks to two services
only, enforced by the Content-Security-Policy in `index.html`: the Modrinth API
and the CurseForge API. The wordmark font comes from Google Fonts.

- **CurseForge API key:** saved in the browser's `localStorage` if you enter one,
  and sent only to CurseForge. `localStorage` is shared by every page on the same
  `github.io` address, so on a shared computer empty the field when you are done.
- **Modrinth answers:** kept in `sessionStorage` until you close the tab.
- **CurseForge answers:** never stored, as its API terms require.

Never commit a key: `.env` is git-ignored, and a key in the page's source would
be public.

## Reporting a Vulnerability

If you find a security vulnerability, please:

1. Open a **private security advisory** on GitHub.
2. Or email: [LordZNC@zcastle.nexus](mailto:LordZNC@zcastle.nexus)

**Please don't disclose vulnerabilities publicly until they've been fixed.**
