import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadPlugin } from '@kettuai/plugin-api/testing'

const root = resolve(import.meta.dirname, '..')
process.chdir(root)
const files = [
  'plugin.json', 'sh.kettu/main.js', 'assets/icon.png', '.kettu/listing.json',
  'README.md', 'README.zh-CN.md', 'LICENSE',
]
const contents = new Map()
let size = 0
for (const file of files) {
  assert.ok(lstatSync(file).isFile() && realpathSync(file) === resolve(file), file)
  const data = readFileSync(file)
  assert.ok(data.length, file)
  size += data.length
  contents.set(file, data)
}
assert.ok(files.length <= 400 && size <= 10_000_000)
assert.ok(contents.get('sh.kettu/main.js').length <= 8_000_000)

const text = key => contents.get(key).toString('utf8')
const pkg = JSON.parse(text('plugin.json'))
const ext = pkg.extensions['sh.kettu']
const listing = JSON.parse(text('.kettu/listing.json'))
assert.equal(pkg.name, 'kettu-replay')
assert.match(pkg.version, /^\d+\.\d+\.\d+$/)
assert.equal(pkg.license, 'MIT')
assert.match(text('LICENSE'), /^MIT License\n/)
assert.equal(ext.script, './sh.kettu/main.js')
assert.equal(pkg.description, listing.description)
assert.equal(pkg.displayName, listing.name)
assert.deepEqual([...ext.permissions].sort(), ['files.read', 'memory', 'sessions.content', 'sessions.summary'])

for (const [lang, name] of [['en', 'README.md'], ['zh-CN', 'README.zh-CN.md']]) {
  const local = lang === listing.language ? listing : listing.locales[lang]
  assert.equal(local.name, ext.title[lang])
  assert.equal(local.description, ext.description[lang])
  for (const item of [local.name, local.description]) {
    assert.ok(item.trim() && !/[\r\n]/.test(item) && Array.from(item).length <= 60, lang)
  }
  for (const permission of ext.permissions) assert.ok(text(name).includes(permission), name)
  assert.ok(text(name).includes(pkg.name + '-' + pkg.version + '.zip'), name)
}

const icon = contents.get('assets/icon.png')
assert.equal(icon.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
assert.equal(icon.toString('ascii', 12, 16), 'IHDR')
const side = icon.readUInt32BE(16)
assert.equal(side, icon.readUInt32BE(20))
assert.ok(side >= 256 && side <= 1024 && icon.length <= 512 * 1024)

// Check the actual entry point with an empty, synthetic host.
const plugin = loadPlugin(root, { sessions: [], turns: {} })
for (const locale of ['en', 'zh-CN']) {
  const req = { view: 'replay', params: {}, locale }
  const opened = await plugin.hook('action.run', { action: 'open', locale })
  assert.equal(opened.open.view, req.view)
  const home = await plugin.hook('view.data', req)
  assert.equal(home.blocks[0].text, 'Kettu Replay')
  assert.equal((await plugin.hook('view.action', { ...req, action: 'scan20' }))?.error, undefined)
  const result = await plugin.hook('view.data', req)
  const tabs = result.blocks.find(b => b.type === 'tabs').tabs
  assert.deepEqual(Array.from(tabs, t => t.id), ['audit', 'corrections', 'tools', 'selection', 'tracking'])
  assert.equal((await plugin.hook('view.action', { ...req, action: 'clear' }))?.error, undefined)
}
console.log('Local package checks passed.', files.length, 'files,', size, 'bytes.')

if (!process.argv.includes('--check')) {
  // Stream a fresh archive so an old ZIP cannot contribute stale files.
  const zip = execFileSync('zip', ['-X', '-q', '-', ...files], {
    maxBuffer: 11_000_000,
    env: { ...process.env, ZIPOPT: '', COPYFILE_DISABLE: '1' },
  })
  assert.ok(zip.length < 10_000_000)
  const dest = 'dist/' + pkg.name + '-' + pkg.version + '.zip'
  mkdirSync('dist', { recursive: true })
  writeFileSync(dest, zip)
  console.log(createHash('sha256').update(zip).digest('hex'), dest)
}
