# Contributing

## Requirements

- Node.js 22.9 or newer for `npm run dev` (Node-RED 5); see `.nvmrc`
- `npm install`

## Try your changes in Node-RED

```sh
npm run dev
```

This builds the package, starts a local Node-RED instance at
<http://localhost:1880> with this package installed, and watches `src/`:

- Changes to `.ts` files are recompiled, then Node-RED restarts.
- Changes to `.html` files and `src/icons/` are copied, then Node-RED restarts.
- Reload the browser after a restart to pick up editor changes.

Options:

- `PORT=1881 npm run dev` uses a different port.
- `npm run dev -- --no-watch` builds once and starts Node-RED without watching.

The Node-RED user directory is `.node-red-dev/` (git-ignored). Your flows,
credentials and `settings.js` live there and survive restarts. Edit
`.node-red-dev/settings.js` to change Node-RED or VSH settings; for example,
set `vshConnectionShowSettings: true` to show the backend settings in the
connection node. Delete the directory to start over with a clean instance.

The bundled example flows are available in the editor via
*Import → Examples → @virtual-smart-home/node-red-virtual-smart-home*.

Connecting a `vsh-connection` node to Alexa needs a real Amazon account and
talks to the production VSH backend. Development builds report version `9.9.9`
to the backend.

## Project layout

| Path                    | Contents                                                     |
| ----------------------- | ------------------------------------------------------------ |
| `src/connection.ts`     | `vsh-connection` config node: MQTT connection to the backend |
| `src/virtual-device.ts` | `vsh-virtual-device` node                                    |
| `src/*.html`            | Editor UI and help text for the nodes                        |
| `src/icons/`            | Node icons, served by Node-RED                               |
| `src/lib/`              | Directives, device types, validators, rate limiting, MQTT    |
| `test/`                 | Unit tests (`node:test`)                                     |
| `scripts/`              | Build and dev scripts                                        |
| `examples/`             | Example flows shipped with the package                       |

`npm run build` compiles `src/` into `dist/`, and copies the `.html` files
and icons next to the compiled nodes, which is where Node-RED looks for them.

## Checks

```sh
npm run typecheck   # type-check src, tests and scripts
npm test            # run the unit tests
npm run build       # build into dist/
```

CI runs all three on every pull request.

## Releases

Releases are published automatically by semantic-release, so use
[Conventional Commits](https://www.conventionalcommits.org/) (`fix: ...`,
`feat: ...`). The `prepack` script builds the package with the release
version stamped in.

There are two release lines:

| Branch   | npm package                                       | Versions | Supports        |
| -------- | ------------------------------------------------- | -------- | --------------- |
| `master` | `@virtual-smart-home/node-red-virtual-smart-home` | 5.x+     | Node-RED 4 and 5 |
| `4.x`    | `node-red-contrib-virtual-smart-home`             | 4.x      | Node-RED 2 to 5  |

`4.x` only gets critical fixes. Both packages register the same node types
(`vsh-connection`, `vsh-virtual-device`), so users can switch packages without
changing their flows; see the upgrade section in the readme. Keep the node
types and the device ID scheme (`vshd-<node id>`) stable on both lines.

The VSH backend sees both lines: `check_version` must accept 4.x and 5.x
versions, and evaluate `isLatestVersion` per line. Otherwise the editor of the
other package refuses to link new connections.
