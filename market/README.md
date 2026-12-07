# Plugin market index

DSH's Discover tab reads **plugin indexes you host yourself**. In the current DSH version there is
no official index to submit to: `@deepseek-ai/dsh-experimental-plugin-market-bundle` states
"There is no official index; Discover lists only the index sources the user adds." Publishing
means shipping this package plus a static format-1 index like the one here.

## Generate

```sh
# Before the first npm release: pin the repository commit (installable today)
node scripts/build-market-index.mjs --source git

# After publishing to npm
node scripts/build-market-index.mjs --source npm
```

Two sources are supported:

| `--source` | Install target | Publish time |
|---|---|---|
| `git` (pin a commit) | `git+<repo>#<commit>` | that commit's time |
| `npm` (default) | `<name>@<version>` | the registry's publish time |

`--commit <sha>` overrides the pinned commit, `--published-at <ISO>` overrides the timestamp, and
`--icon <url>` overrides the icon. In Git mode the icon points at
`https://cdn.jsdelivr.net/gh/<owner>/<repo>@<commit>/icon.svg`, so the artwork matches the exact
installable source; the npm mode uses the npm CDN. The script writes `market/index.json` and stops
instead of guessing a timestamp, because `publishTimestamp` drives Discover's "latest" sorting.

## Host

Any static HTTPS location works. Two options that need no build step:

- **raw GitHub** (works immediately, verified): `https://raw.githubusercontent.com/<owner>/<repo>/main/market/index.json`
- **GitHub Pages**: Settings > Pages > Source `main` / root, then `https://<user>.github.io/<repo>/market/index.json`

The index URL must be canonical `http:`/`https:` with no credentials, query or fragment. Relative
`icon` values resolve against the index URL; an absolute icon must be HTTPS or share the index
origin. Both generated icons are absolute jsDelivr HTTPS URLs.

## Add it in DSH

1. Plugins > enable **Custom plugin indexes** under Experimental plugins.
2. Open **Discover** and add the index URL.
3. Search `commit`, `git`, `conventional` or `提交`, install `dsh-commit-tool`, then restart DSH.

CLI equivalent: `dsh plugin --profile <name> add <install target>`.

## Publishing to npm

The index's npm mode needs a public package. The npm CLI on this machine defaults to the
`npmmirror` registry, which is read-only, so publish explicitly:

```sh
npm login --registry https://registry.npmjs.org
npm publish --registry https://registry.npmjs.org --access public
node scripts/build-market-index.mjs --source npm
```

Keep `engines.dsh` identical in `package.json` and the index: Discover computes compatibility from
the index, while installation checks the package manifest. Detail pages are read from the version's
own source (`meta.detail`, then the README), so `docs/` must ship inside the package.
