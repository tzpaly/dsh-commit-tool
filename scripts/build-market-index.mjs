#!/usr/bin/env node
/**
 * Generate the format-1 DSH plugin market index for this package.
 *
 * Reads the package identity from package.json, the display copy from the
 * exported locale files, and the publish time from the npm registry (or an
 * explicit `--published-at`). Output is `market/index.json`, which can be
 * hosted as a static file and added to DSH under Discover.
 *
 * Usage:
 *   node scripts/build-market-index.mjs
 *   node scripts/build-market-index.mjs --published-at 2026-12-07T00:00:00Z
 *   node scripts/build-market-index.mjs --out market/index.json --icon-base https://cdn.jsdelivr.net/npm
 *
 * Without a registry reachable and without `--published-at`, the script stops
 * instead of guessing a timestamp: a wrong publishTimestamp sorts the entry
 * incorrectly in Discover.
 */

import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Read and parse one JSON file relative to the repository root. */
async function readJson(relativePath) {
  return JSON.parse(await readFile(join(root, relativePath), 'utf8'))
}

/** Parse `--name value` and `--name=value` flags. */
function parseArgs(argv) {
  const options = { out: 'market/index.json', iconBase: 'https://cdn.jsdelivr.net/npm', registry: 'https://registry.npmjs.org' }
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

const options = parseArgs(process.argv.slice(2))
const manifest = await readJson('package.json')
const locales = { en: await readJson('locale/en.json'), zh: await readJson('locale/zh.json') }

const publishTimestamp = options.publishedAt === undefined
  ? await registryPublishSeconds(options.registry, manifest.name, manifest.version)
  : unixSeconds(options.publishedAt)

const version = {
  version: manifest.version,
  publishTimestamp,
  source: { type: 'npm' },
  engines: { dsh: manifest.engines?.dsh ?? '' },
}
if (version.engines.dsh === '') throw new Error('package.json needs engines.dsh: the market compatibility check reads it')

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
      icon: `${options.iconBase.replace(/\/$/, '')}/${manifest.name}@${manifest.version}/icon.svg`,
      author: typeof manifest.author === 'string' ? manifest.author : undefined,
      homepage: manifest.homepage,
      repository: { url: repositoryUrl(manifest.repository) },
      metadata: { category: 'dev', keywords: manifest.keywords ?? [] },
      versions: [version],
    },
  ],
}

const output = join(root, options.out)
await mkdir(dirname(output), { recursive: true })
await writeFile(output, `${JSON.stringify(index, null, 2)}\n`, 'utf8')
console.log(`wrote ${options.out} (${manifest.name}@${manifest.version}, publishTimestamp=${publishTimestamp})`)
