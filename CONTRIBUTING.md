# Contributing to Whaaaam

First off, thank you for considering contributing to Whaaaam! It's people like you that make this tool better for everyone in the Minecraft modding community.

## Code of Conduct

This project adheres to a [Code of Conduct](CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code. Please report unacceptable behavior to the project maintainers.

## How Can I Contribute?

### Reporting Bugs

Before creating a bug report, please check existing issues to avoid duplicates. When you create a bug report, include as many details as possible:

- **Use a clear and descriptive title**
- **Describe the exact steps to reproduce the problem**
- **Describe the behavior you observed and what you expected**
- **Include your browser, or your Node.js version for the command line**
- **If applicable, include the mod URLs you were analyzing**

Use our [bug report template](https://github.com/Lord-ZuzurNC/Whaaaam/issues/new?template=bug_report.yml) to get started.

### Suggesting Features

Feature requests are welcome! Please use our [feature request template](https://github.com/Lord-ZuzurNC/Whaaaam/issues/new?template=feature_request.yml) and include:

- **A clear description of the feature**
- **Why this feature would be useful**
- **Any implementation ideas you might have**

### Pull Requests

1. **Fork the repository** and create your branch from `main`
2. **Make your changes** following the coding style below
3. **Test your changes** thoroughly
4. **Commit with clear messages** (see commit guidelines below)
5. **Push to your fork** and submit a pull request

## Development Setup

```bash
# Clone your fork
git clone https://github.com/YOUR_USERNAME/Whaaaam.git
cd Whaaaam

# Run the tests
npm test

# Run the page, then open http://localhost:8000
python3 -m http.server --bind 127.0.0.1

# Or run the command line
node cli.js --help
```

## Coding Style

### JavaScript

- Use `const` and `let` instead of `var`
- Use meaningful function and variable names
- Keep functions focused and reasonably sized

### HTML/CSS

- Use semantic HTML elements
- Keep CSS organized and consistent with existing styles
- Test both themes

## Commit Guidelines

- Use clear, descriptive commit messages
- Start with a verb in present tense (e.g., "Add", "Fix", "Update")
- Keep the first line under 72 characters
- Reference issues when relevant (e.g., "Fix #123")

**Examples:**

```text
Add support for modpacks in CurseForge
Fix version parsing for NeoForge mods
Update README with new installation steps
```

## Project Structure

```bash
Whaaaam/
├── index.html           # The page
├── cli.js               # The command line
├── core.test.js         # Tests
└── static/
    ├── core.js          # Links, API calls, verdict, exports (shared)
    ├── app.js           # Page behaviour
    ├── theme-init.js    # Sets the theme before first paint
    └── styles.css       # Design system
```

## Adding a New Provider

Want to add support for another mod platform? Here's how:

Everything happens in `static/core.js`:

1. Add the site to `HOSTS`, and its mod address pattern to `MOD_PATHS`
2. Write a function that returns `{ id, slug, name, versions }`, where `versions`
   comes from `sortedPairs(pairsOf(...))`
3. Call it from `check()` in `checkUrls`
4. Allow the API's address in `connect-src`, in `index.html`
5. Add a test in `core.test.js`, then submit a pull request!

The API must accept calls from a browser (CORS), since there is no server.

## Questions?

Feel free to open an issue for any questions about contributing. We're happy to help!

---

Thank you for contributing!
