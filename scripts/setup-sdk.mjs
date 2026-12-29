// The test harness ships in the Kettu repository and has no npm release.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, renameSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'

const revision = '3dcbb083bb747ccd4ef57eda92e5eb0f00c2a66b'
const origin = 'https://github.com/KettuAI/Kettu.git'
const target = resolve(import.meta.dirname, '..', '.sdk')
const git = (cwd, ...args) =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()

if (!existsSync(target)) {
  const tmp = mkdtempSync(target + '-')
  try {
    git(tmp, 'init', '--quiet')
    git(tmp, 'remote', 'add', 'origin', origin)
    git(tmp, 'sparse-checkout', 'set', '--no-cone', '/packages/plugin-api/')
    git(tmp, 'fetch', '--quiet', '--depth=1', '--filter=blob:none', 'origin', revision)
    git(tmp, 'checkout', '--quiet', '--detach', 'FETCH_HEAD')
    renameSync(tmp, target)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}

if (!existsSync(resolve(target, 'packages/plugin-api/testing.mjs')) ||
    git(target, 'rev-parse', 'HEAD') !== revision) {
  throw new Error('Existing .sdk does not match the pinned Kettu SDK. Move it aside and run setup:sdk again.')
}
console.log('Kettu SDK ready at', revision)
