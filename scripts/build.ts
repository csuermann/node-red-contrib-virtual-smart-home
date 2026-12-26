/**
 * Builds the package into dist/.
 *
 *   tsx scripts/build.ts            development build (reports version 9.9.9)
 *   tsx scripts/build.ts --release  stamps the package version (used by prepack)
 *
 * Node-RED expects each node's .html file and the icons/ directory next to the
 * node's .js file, so they are copied from src/ into dist/.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const ROOT = path.resolve(__dirname, '..')
export const SRC = path.join(ROOT, 'src')
export const DIST = path.join(ROOT, 'dist')

export function compile(): void {
  const tsc = require.resolve('typescript/bin/tsc')
  execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], {
    cwd: ROOT,
    stdio: 'inherit',
  })
}

/** Copies .html files and icons/ from src/ to dist/. */
export function copyAssets(): void {
  fs.mkdirSync(DIST, { recursive: true })

  for (const file of fs.readdirSync(SRC)) {
    if (file.endsWith('.html')) {
      fs.copyFileSync(path.join(SRC, file), path.join(DIST, file))
    }
  }

  fs.cpSync(path.join(SRC, 'icons'), path.join(DIST, 'icons'), {
    recursive: true,
  })
}

/** Writes the given version into the compiled output. */
export function stampVersion(version: string): void {
  fs.writeFileSync(
    path.join(DIST, 'lib', 'version.js'),
    `"use strict";\nObject.defineProperty(exports, "__esModule", { value: true });\nexports.VSH_VERSION = ${JSON.stringify(version)};\n`
  )
  // fetched by the connection node's editor UI
  fs.writeFileSync(path.join(DIST, 'icons', 'version.txt'), `${version}\n`)
}

export function build({ release = false } = {}): void {
  fs.rmSync(DIST, { recursive: true, force: true })
  compile()
  copyAssets()

  if (release) {
    const version =
      process.env.npm_package_version ??
      JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'))
        .version
    stampVersion(version)
    console.log(`built release ${version}`)
  } else {
    console.log('built development version')
  }
}

if (require.main === module) {
  build({ release: process.argv.includes('--release') })
}
