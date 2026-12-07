#!/usr/bin/env node
/**
 * Generate the format-1 DSH plugin market index for this package.
 *
 * Two sources are supported:
 *   --source npm  (default)  `name@version` from the registry; publish time from npm.
 *   --source git             a pinned commit of this repository; publish time from the commit.
 *
 * The Git source exists so Discover can install before a first npm release; the
 * npm source is the normal mode once the package is published. Display copy comes
 * from locale/en.json and locale/zh.json, and the icon always points at the exact
 * source that is installable (jsDelivr for npm, jsDelivr gh for a commit).
 *
 * Usage:
 *   node scripts/build-market-index.mjs
 *   node scripts/build-market-index.mjs --source git --commit <40-hex-sha>
 *   node scripts/build-market-index.mjs --published-at 2026-12-07T00:00:00Z
 *   node scripts/build-market-index.mjs --out market/index.json --icon https://example.com/icon.svg
 */

import { execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const NPM_CDN = 'https://cdn.jsdelivr.net/npm'
const GH_CDN = 'https://cdn.jsdelivr.net/gh'

/** Read and parse one JSON file relative to the repository root. */
async function readJson(relativePath) {
  return JSON.parse(await readFile(join(root, relativePath), 'utf8'))
}

/** Parse `--name value` and `--name=value` flags. */
function parseArgs(argv) {
  const options = { out: 'market/index.json', source: 'npm', registry: 'https://registry.npmjs.org' }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) throw new Error(`unknown argument: ${token}`)
    const separator = token.indexOf('=')
    const name = (separator === -1 ? token.slice(2) : token.slice(2, separator)).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase())
    const value = separator === -1 ? argv[index += 1] : token.slice(separator + 1)
    if (value === undefined) throw new Error(`${token} needs a value`)
    options[name] = value
  }
  return options
}

/** Unix seconds for an ISO timestamp, so the index matches npm's `time` field. */
function unixSeconds(iso) {
  const milliseconds = Date.parse(iso)
  if (Number.isNaN(milliseconds)) throw new Error(`--published-at is not an ISO timestamp: ${iso}`)
  return Math.floor(milliseconds / 1000)
}

/** Run git in the repository root and trim the output. */
function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

/** Ask the registry for the publish time of one exact version. */
async function registryPublishSeconds(registry, name, version) {
  const url = `${registry.replace(/\/$/, '')}/${name.replace('/', '%2F')}`
  const response = await fetch(url, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error(`registry ${url} answered ${response.status}`)
  const document = await response.json()
  const published = document.time?.[version]
  if (typeof published !== 'string') throw new Error(`${name}@${version} is not published on ${registry}`)
  return unixSeconds(published)
}

/** Localized copy from the package locale files, falling back to package.json. */
function localized(files, key, fallback) {
  const text = { en: fallback }
  for (const [language, file] of Object.entries(files)) {
    const value = file?.meta?.[key]
    if (typeof value === 'string' && value.trim() !== '') text[language] = value.trim()
  }
  return text
}

/** Repository URL for the index, accepting either the string or object form. */
function repositoryUrl(repository) {
  const raw = typeof repository === 'string' ? repository : repository?.url
  if (typeof raw !== 'string') throw new Error('package.json needs repository.url')
  return raw.replace(/^git\+/, '').replace(/\.git$/, '')
}

/** Owner and repository name of an https GitHub URL. */
function repositoryPath(url) {
  const match = /^https:\/\/github\.com\/([^/]+)\/([^/]+)$/.exec(url)
  if (match === null) throw new Error(`expected an https://github.com/<owner>/<repo> URL, got ${url}`)
  return { owner: match[1], repository: match[2] }
}

const options = parseArgs(process.argv.slice(2))
const manifest = await readJson('package.json')
const locales = { en: await readJson('locale/en.json'), zh: await readJson('locale/zh.json') }
const repository = repositoryUrl(manifest.repository)

if (manifest.engines?.dsh === undefined || manifest.engines.dsh.trim() === '') {
  throw new Error('package.json needs engines.dsh: the market compatibility check reads it')
}

const source = options.source === 'npm'
  ? { type: 'npm' }
  : options.source === 'git'
    ? { type: 'git', url: repository, commit: (options.commit ?? git('rev-parse', 'HEAD')).toLowerCase() }
    : (() => { throw new Error(`--source must be npm or git, got ${options.source}`) })()

if (source.type === 'git' && !/^[0-9a-f]{40}$/u.test(source.commit)) {
  throw new Error(`--commit must be a full 40-hex-digit sha, got ${source.commit}`)
}

const publishTimestamp = options.publishedAt !== undefined
  ? unixSeconds(options.publishedAt)
  : source.type === 'npm'
    ? await registryPublishSeconds(options.registry, manifest.name, manifest.version)
    : Number(git('log', '-1', '--format=%ct', source.commit))

const { owner, repository: repoName } = repositoryPath(repository)
const icon = options.icon ?? (source.type === 'npm'
  ? `${NPM_CDN}/${manifest.name}@${manifest.version}/icon.svg`
  : `${GH_CDN}/${owner}/${repoName}@${source.commit}/icon.svg`)

const index = {
  format: 1,
  title: { en: `${manifest.name} plugins`, zh: `${manifest.name} 插件` },
  metadata: {
    categories: { dev: { title: { en: 'Developer tools', zh: '开发工具' } } },
  },
  plugins: [
    {
      name: manifest.name,
      title: localized(locales, 'title', manifest.name),
      description: localized(locales, 'description', manifest.description),
      icon,
      author: typeof manifest.author === 'string' ? manifest.author : undefined,
      homepage: manifest.homepage,
      repository: { url: repository },
      metadata: { category: 'dev', keywords: manifest.keywords ?? [] },
      versions: [
        {
          version: manifest.version,
          publishTimestamp,
          source,
          engines: { dsh: manifest.engines.dsh },
        },
      ],
    },
  ],
}

const output = join(root, options.out)
await mkdir(dirname(output), { recursive: true })
await writeFile(output, `${JSON.stringify(index, null, 2)}\n`, 'utf8')
const target = source.type === 'npm' ? `${manifest.name}@${manifest.version}` : `${source.url}#${source.commit}`
console.log(`wrote ${options.out} (${target}, publishTimestamp=${publishTimestamp})`)
