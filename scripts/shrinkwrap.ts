/**
 * Writes npm-shrinkwrap.json from package-lock.json, without dev-only
 * packages. Run by `prepack`.
 *
 * npm installs every package listed in a dependency's shrinkwrap when it is
 * installed from the registry, including entries flagged `dev`. Copying the
 * lockfile as-is made each install pull in Node-RED, TypeScript and the rest
 * of the dev tooling (~170 MB).
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(__dirname, '..')

interface LockfilePackage {
  dev?: boolean
  devDependencies?: Record<string, string>
  [key: string]: unknown
}

interface Lockfile {
  lockfileVersion: number
  packages: Record<string, LockfilePackage>
  [key: string]: unknown
}

export function withoutDevPackages(lockfile: Lockfile): Lockfile {
  if (lockfile.lockfileVersion < 2) {
    throw new Error(
      `unsupported lockfileVersion ${lockfile.lockfileVersion}, expected 2 or 3`
    )
  }

  const packages: Record<string, LockfilePackage> = {}

  for (const [location, pkg] of Object.entries(lockfile.packages)) {
    if (location === '') {
      // the root package: keep it, but without its dev dependencies
      const { devDependencies: _, ...root } = pkg
      packages[location] = root
    } else if (!pkg.dev) {
      packages[location] = pkg
    }
  }

  return { ...lockfile, packages }
}

if (require.main === module) {
  const lockfile: Lockfile = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf-8')
  )
  const shrinkwrap = withoutDevPackages(lockfile)

  fs.writeFileSync(
    path.join(ROOT, 'npm-shrinkwrap.json'),
    JSON.stringify(shrinkwrap, null, 2) + '\n'
  )

  const removed =
    Object.keys(lockfile.packages).length -
    Object.keys(shrinkwrap.packages).length
  console.log(`wrote npm-shrinkwrap.json (${removed} dev-only packages left out)`)
}
