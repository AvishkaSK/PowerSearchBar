# Dependency security review

## Review on 22 December 2026

The current production audit and full dependency audit report **zero known advisories** after updating the lockfile and build-tool overrides. The full audit initially reported 1 critical, 25 high and 6 moderate findings in development/build dependencies. Patched versions selected from the registry's advisory ranges are cross-spawn 7.1.1, minimatch 11.0.10, tar 8.0.2, plist 5.0.1 and semver 5.7.3 / 6.3.2 / 7.8.6. Existing undici and fast-uri overrides remain.

Some build dependencies required major-version overrides. Use Node.js 24 for the build: tar 8 requires Node 22 or later, and plist 5 is ESM. The Windows NSIS build succeeded with these overrides. macOS packaging is not qualified by these Windows checks. The package lock records the exact resolved graph; re-run audit and installer verification before each release.

The public V1.0 scope is Windows 10/11 x64. Windows 7/8 are not supported; clean-machine tests, real 2 GB hardware testing and Windows code signing remain incomplete. Registry audits do not certify the security of the complete Electron/Chromium application or its native binaries.

## Historical review

Reviewed 21 November 2026 using `pnpm audit` against the configured registry. This is a point-in-time advisory check, not a security certification.

- Electron was updated from 38.8.6 (unsupported) to 45.4.1, a supported release at the time of review. Verify Electron's current support status before each release: https://releases.electronjs.org/schedule
- PDF.js was updated from 5.7.284 to 6.2.108, addressing the high-severity advisory reported by the registry for versions before 6.2.108. The application also sets `isEvalSupported: false` when loading PDFs; this setting is not a substitute for updates.
- Compatible pnpm overrides were added for vulnerable build-tool `undici` 6.x and `fast-uri` 3.x releases. The production audit reported zero advisories.
- The full audit reported one moderate advisory for `minimatch` in electron-builder's development dependencies: https://github.com/advisories/GHSA-g3hv-75wg-m249 . It was not reported as a production dependency. The available patched major release may not be compatible with the build chain; do not blindly override it. Monitor upstream fixes and avoid building untrusted glob input. Re-run the full audit before publishing.
- Audit results change over time and do not cover every native binary, Electron/Chromium vulnerability, malicious file or configuration error. Review component releases and test updates before shipping.
