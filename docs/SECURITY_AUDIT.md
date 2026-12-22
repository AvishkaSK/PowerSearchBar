# Dependency security review

Reviewed 21 November 2026 using `pnpm audit` against the configured registry. This is a point-in-time advisory check, not a security certification.

- Electron was updated from 38.8.6 (unsupported) to 45.4.1, a supported release at the time of review. Verify Electron's current support status before each release: https://releases.electronjs.org/schedule
- PDF.js was updated from 5.7.284 to 6.2.108, addressing the high-severity advisory reported by the registry for versions before 6.2.108. The application also sets `isEvalSupported: false` when loading PDFs; this setting is not a substitute for updates.
- Compatible pnpm overrides were added for vulnerable build-tool `undici` 6.x and `fast-uri` 3.x releases. The production audit reported zero advisories.
- The full audit reported one moderate advisory for `minimatch` in electron-builder's development dependencies: https://github.com/advisories/GHSA-g3hv-75wg-m249 . It was not reported as a production dependency. The available patched major release may not be compatible with the build chain; do not blindly override it. Monitor upstream fixes and avoid building untrusted glob input. Re-run the full audit before publishing.
- Audit results change over time and do not cover every native binary, Electron/Chromium vulnerability, malicious file or configuration error. Review component releases and test updates before shipping.
