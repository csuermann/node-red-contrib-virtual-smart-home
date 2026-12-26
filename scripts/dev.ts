/**
 * Starts a local Node-RED instance with this package installed, for testing
 * the nodes and their editor UI.
 *
 *   npm run dev                 build, watch src/ and restart Node-RED on changes
 *   npm run dev -- --no-watch   build once and start Node-RED
 *
 * Environment variables:
 *   PORT         editor port (default: 1880)
 *
 * The Node-RED user directory lives in .node-red-dev/ (git-ignored). Delete it
 * to start over with a clean instance. Its settings.js is only created once,
 * so you can edit it freely.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { DIST, ROOT, SRC, build, copyAssets } from './build'

const USER_DIR = path.join(ROOT, '.node-red-dev')
const PACKAGE_NAME = require('../package.json').name as string
const PORT = Number(process.env.PORT ?? 1880)
const WATCH = !process.argv.includes('--no-watch')

const SETTINGS_TEMPLATE = `// Node-RED settings for local development of ${PACKAGE_NAME}.
// Created by \`npm run dev\`; edit freely, it won't be overwritten.
// See https://nodered.org/docs/user-guide/runtime/configuration
module.exports = {
  uiPort: process.env.PORT || 1880,
  flowFile: 'flows.json',
  // keep dev credentials readable; never use this for a real installation
  credentialSecret: false,

  // VSH-specific settings (see src/connection.ts):
  // vshConnectionShowSettings: true,
  // vshConnectionDefaultBackendUrl: 'https://...',
  // vshConnectionDefaultLwaClientId: 'amzn1.application-oa2-client....',

  logging: {
    console: { level: 'info', metrics: false, audit: false },
  },
  // don't ask for telemetry consent on every fresh dev instance
  telemetry: { enabled: false },
  editorTheme: {
    projects: { enabled: false },
    tours: false,
  },
}
`

function log(message: string): void {
  console.log(`\x1b[36m[dev]\x1b[0m ${message}`)
}

/** Creates the Node-RED user dir and links this package into it. */
function setUpUserDir(): void {
  fs.mkdirSync(path.join(USER_DIR, 'node_modules'), { recursive: true })

  const settingsFile = path.join(USER_DIR, 'settings.js')
  if (!fs.existsSync(settingsFile)) {
    fs.writeFileSync(settingsFile, SETTINGS_TEMPLATE)
    log(`created ${path.relative(ROOT, settingsFile)}`)
  }

  const packageFile = path.join(USER_DIR, 'package.json')
  if (!fs.existsSync(packageFile)) {
    fs.writeFileSync(
      packageFile,
      JSON.stringify(
        {
          name: 'node-red-dev-instance',
          private: true,
          description: `Local Node-RED instance for developing ${PACKAGE_NAME}`,
        },
        null,
        2
      ) + '\n'
    )
  }

  // Link the project root into the user dir, the same as
  // `npm install <path>` would. Dependencies resolve from the project's
  // node_modules because require() follows the symlink.
  const link = path.join(USER_DIR, 'node_modules', PACKAGE_NAME)
  let isLinked = false
  try {
    isLinked = fs.realpathSync(link) === fs.realpathSync(ROOT)
  } catch {
    // link doesn't exist yet
  }
  if (!isLinked) {
    fs.rmSync(link, { recursive: true, force: true })
    // scoped package names need their @scope directory
    fs.mkdirSync(path.dirname(link), { recursive: true })
    fs.symlinkSync(ROOT, link, 'junction')
    log(`linked ${PACKAGE_NAME} into ${path.relative(ROOT, USER_DIR)}`)
  }
}

const children: ChildProcess[] = []
let nodeRed: ChildProcess | null = null
let isShuttingDown = false
let isRestarting = false

function startNodeRed(): void {
  const redJs = require.resolve('node-red/red.js')
  nodeRed = spawn(process.execPath, [redJs, '--userDir', USER_DIR], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, PORT: String(PORT) },
  })
  nodeRed.on('exit', (code, signal) => {
    nodeRed = null
    if (!isShuttingDown && !isRestarting) {
      log(`Node-RED exited (${signal ?? code}); waiting for changes...`)
    }
  })
  log(`Node-RED editor: http://localhost:${PORT}`)
}

function stopNodeRed(): Promise<void> {
  const child = nodeRed
  if (!child) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const forceKill = setTimeout(() => child.kill('SIGKILL'), 5000)
    child.once('exit', () => {
      clearTimeout(forceKill)
      resolve()
    })
    child.kill('SIGINT')
  })
}

let restartTimer: NodeJS.Timeout | null = null

/** Debounced restart, so a burst of file changes causes a single restart. */
function scheduleRestart(reason: string): void {
  if (restartTimer) {
    clearTimeout(restartTimer)
  }
  restartTimer = setTimeout(async () => {
    restartTimer = null
    isRestarting = true
    log(`${reason} - restarting Node-RED...`)
    await stopNodeRed()
    isRestarting = false
    if (!isShuttingDown) {
      startNodeRed()
    }
  }, 500)
}

/**
 * Runs `tsc --watch` and calls `onCompiled` after every compilation without
 * errors. tsc prints "Found N errors. Watching for file changes." each time.
 */
function watchTypeScript(onCompiled: (isFirst: boolean) => void): void {
  const tsc = spawn(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      '-p',
      'tsconfig.build.json',
      '--watch',
      '--preserveWatchOutput',
    ],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'inherit'] }
  )
  children.push(tsc)

  let isFirst = true
  let buffer = ''
  tsc.stdout!.on('data', (chunk: Buffer) => {
    process.stdout.write(chunk)
    buffer += chunk.toString()
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      const match = line.match(/Found (\d+) errors?\. Watching for file changes/)
      if (!match) {
        continue
      }
      if (match[1] === '0') {
        onCompiled(isFirst)
        isFirst = false
      } else {
        log('fix the TypeScript errors above to (re)start Node-RED')
      }
    }
  })
}

function watch(): void {
  copyAssets()

  watchTypeScript((isFirst) => {
    if (isFirst && !nodeRed) {
      startNodeRed()
    } else {
      scheduleRestart('TypeScript sources rebuilt')
    }
  })

  // .html files and icons are copied, not compiled.
  // Node-RED loads editor HTML only at startup, so restart for those too.
  fs.watch(SRC, { recursive: true }, (_event, filename) => {
    if (filename && !filename.endsWith('.ts')) {
      copyAssets()
      scheduleRestart(`${filename} changed`)
    }
  })
}

async function shutdown(): Promise<void> {
  if (isShuttingDown) {
    return
  }
  isShuttingDown = true
  for (const child of children) {
    child.kill()
  }
  await stopNodeRed()
  process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

setUpUserDir()
if (WATCH) {
  // Node-RED starts after the initial compilation
  fs.rmSync(DIST, { recursive: true, force: true })
  watch()
} else {
  build()
  startNodeRed()
}
