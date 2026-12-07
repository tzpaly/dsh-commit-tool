# Plugin market index

DSH's Discover tab reads **plugin indexes you host yourself**. In the current DSH
version there is no official index to submit to: `@deepseek-ai/dsh-experimental-plugin-market-bundle`
states "There is no official index; Discover lists only the index sources the user adds."
Publishing means shipping this package plus a static format-1 index like the one here.

## Generate

```sh
node scripts/build-market-index.mjs                       # reads the publish time from npm
node scripts/build-market-index.mjs --published-at 2026-12-07T00:00:00Z   # before npm is reachable
```

The script writes `market/index.json` from `package.json` plus `locale/en.json` and
`locale/zh.json`. It stops instead of guessing when the version is neither on the registry nor
given a timestamp, because `publishTimestamp` drives Discover's "latest" sorting.

## Host

Any static HTTPS location works. GitHub Pages is enough:

1. Push this repository.
2. Settings > Pages > Source: `main` branch, `/` root.
3. The index is then `https://<user>.github.io/dsh-commit-tool/market/index.json`.

The index URL must be canonical `http:`/`https:` with no credentials, query or fragment.
Relative `icon` values resolve against the index URL; an absolute icon must be HTTPS or share
the index origin. This index points at `https://cdn.jsdelivr.net/npm/<name>@<version>/icon.svg`,
so the icon always matches the published version.

## Add it in DSH

1. Plugins > enable **Custom plugin indexes** under Experimental plugins.
2. Open **Discover** and add the index URL.
3. Install `dsh-commit-tool`, then restart DSH.

CLI equivalent: `dsh plugin --profile <name> add dsh-commit-tool@0.1.0`.

## Keep it in sync

Every release needs a regenerated index: a new entry in `versions[]` with that version's
`publishTimestamp`, `source` and `engines.dsh`. Keep `engines.dsh` identical to `package.json`,
because Discover computes compatibility from the index while installation checks the package
manifest. Detail pages are read from the version's own source (`meta.detail`, then the README),
so `docs/` must ship inside the npm package.
