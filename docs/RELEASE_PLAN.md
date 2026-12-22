# Power Search release plan

**22 December 2026: PUBLIC RELEASE HOLD.** Preserve the original UI and features. Windows 7/8 compatibility is required but remains unresolved. The native redesign is archived separately and is not the release product. See [current V1 status](V1_RELEASE_STATUS.md); the historical reviews below do not qualify the new build for public release.

Status: development / pre-release. Direct Windows download selected by the publisher. Product and support name: Power Search by AVI'S HOME. Support: microworker0624@gmail.com.

## Release gates

1. Run the maintained test suite and packaged-app tests, audit production and build dependencies, and review remaining advisories. Electron must remain on a supported version.
2. On separate clean Windows 10 and Windows 11 x64 environments test first install as a standard user, start-menu and desktop shortcuts, setup, keyboard shortcut conflicts, indexing, search/filters, restart, upgrade preserving settings, uninstall, and removal of local data. Record version, machine and results. A test on the developer's existing machine is not a clean-machine test.
3. Measure startup, idle RAM, indexing RAM/CPU, search latency and cancellation with realistic sizes and low-spec machines. Test text PDFs, scanned/encrypted files, inaccessible paths, removable drives, long paths, display scaling, keyboard navigation, high contrast and screen readers. Avoid speed, accessibility or privacy claims not supported by tests.
4. Complete the third-party license review, verify ownership and permission for the app and assets, and perform trademark clearance for Power Search in relevant jurisdictions. A similarly named product exists; this is not a legal opinion. Publish the reviewed privacy policy and provide the support email on the download page.
5. Obtain a trusted code-signing identity if possible, sign both the app and installer and verify signatures on a separate machine. The publisher-selected direct-download path has no signing credential configured. A signed new release may still show SmartScreen warnings. A Microsoft Store MSIX route can be explored separately; do not assume the Store's MSIX signing process applies to a submitted EXE installer.
6. Publish only from a publisher-controlled HTTPS location with version, release notes, SHA-256 checksum and support details. Check the actual installer against the documented hash before publication. A source repository or hosting account and public URL have not been supplied.

## Updates

Signed-manifest Drive update code is implemented, with the feed deliberately inactive while public release is held. The publisher's Drive folder exists and its public reader access was verified. Publisher update keys are local and excluded from source and builds. Follow [Update publishing](UPDATE_PUBLISHING.md) after all compatibility and release gates pass. Windows Authenticode signing and real upgrade/rollback testing are still required; update-manifest signatures do not replace them.

## Current dependency review

Electron 45 and PDF.js 6 are being tested as replacements for unsupported Electron 38 and the older PDF.js release. Consult the latest `pnpm audit` output before release. Developer/build-tool advisories must be reviewed separately from production dependencies. A clean build, signed release, clean-machine testing and final legal review are still pending.

## Review performed on 21 November 2026

- Maintained tests: 18 passed with Electron 45.4.1 and PDF.js 6.2.108. These include local search, PDF extraction, folder locations, first-use setup, settings, support email and scrolling. Historical tests for removed interfaces are retained separately.
- Production dependency audit: zero known advisories at review time. Full audit: one moderate advisory in the development/build dependency minimatch. See `SECURITY_AUDIT.md`.
- One synthetic 1,000-short-PDF run on the developer machine measured approximately 3.14 seconds initial indexing, 0.38 seconds unchanged rescan, 2.01 ms median / 3.15 ms p95 worker search and 214 MB sampled process peak RSS. It is not a whole-application, idle-RAM, long-PDF, low-spec-machine or clean-machine result, and should not be used as a universal marketing claim.
- Direct download and support address selected. Hosting, a trusted signing identity, external trademark clearance and public privacy-policy publication remain to be arranged. No clean Windows virtual machines were available for installation/upgrade/uninstall verification during this review.

The review package `release/review-1.2.0/PowerSearch-Setup-1.2.0.exe` was built successfully with Electron 45.4.1. SHA-256: `7294257FE02DB6F985D537596CEAB2EA71A70FCBCC3386F2E6A02806E6745153`. Authenticode reports `NotSigned`. The exact unpacked build passed first-use, settings/support, search/filter/scrolling and PDF search/preview checks using temporary data. The installer itself has not been installed, upgraded or uninstalled on a clean machine; do not treat those checks as complete. The available VirtualBox inventory contained an Ubuntu VM but no clean Windows VM.
