/**
 * Version reported to the VSH backend.
 *
 * `9.9.9` is the development placeholder. `npm run build -- --release` (run by
 * `prepack`) overwrites the compiled file with the actual package version.
 * The editor gets it via RED.settings.vshConnectionVersion.
 */
export const VSH_VERSION: string = '9.9.9'
