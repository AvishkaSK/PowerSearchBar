# Power Search V1.0 release status

Public release is **on hold**. Windows 7 and Windows 8 compatibility is required, and the existing Power Search interface and features must be preserved.

The product on `main` is the original Electron application with incremental improvements. The full-window native redesign is archived on `experiment/native-compatibility`; it is not the release product. Its binaries in `release/experiments` must not be distributed.

## Work included in the original app

- Version 1.0.0, PowerSearch launch animation, existing search layout and filters retained.
- Clear settings for background/tray operation, sign-in startup and searchable folders.
- About/version, personal-use license and third-party notices.
- Low-memory option: bounded new scans and extracted text; smaller PDF extraction limits; periodic refresh instead of recursive watchers; continuous interface animations disabled.
- Signed Google Drive update manifest verification, bounded streaming download, SHA-256 verification and verified installation on quit or explicit restart.
- Per-user Windows installer configured to run without elevation, with icons and license page.

## Compatibility

| Platform | Status |
|---|---|
| Windows 11 x64 | Development-machine source/package checks; clean-machine qualification still pending |
| Windows 10 x64 | Runtime target; clean-machine install/run/upgrade/uninstall testing pending |
| Windows 7 / 8 / 8.1 | **Not supported by the current Electron runtime; unresolved release blocker** |
| 2 GB RAM hardware | Low-memory limits implemented; real 2 GB hardware qualification pending |

Electron removed Windows 7/8/8.1 support from version 23 onward: [official compatibility notice](https://www.electronjs.org/blog/windows-7-to-8-1-deprecation-notice.). Reverting to an obsolete Electron runtime is not a completed compatibility solution. A future compatibility implementation must preserve the existing interface and search behavior, and needs separate validation on each required OS.

## Distribution and updates

The publisher's `PowerSearch` folder was created in `avishkautube21@gmail.com` and its public reader sharing was verified. No original-app installer has been publicly uploaded as part of this held release. An experimental native manifest was moved to private staging and its private permissions verified.

The original app's update feed is intentionally not enabled (`manifestFileId` remains blank). The updater must not activate or announce a public V1.0 release until the compatibility hold is resolved. Signing keys remain local under the ignored `.release-keys` directory; they must be backed up privately. They are not Windows Authenticode certificates.

No trusted Windows code-signing certificate is configured. Installer UAC behavior and Windows SmartScreen trust are separate matters; a per-user installer does not remove an unsigned-publisher warning.

## Remaining release checks

Resolve Windows 7/8 compatibility while preserving the original UI/features; test clean installs, upgrades and uninstalls on all supported systems; measure full-app performance on 2 GB RAM hardware; review licensing and dependency advisories; obtain/verify code signing; enable the signed update feed only after those gates pass.

## Validation on 22 December 2026

- Maintained original-app checks: 24 passed, including search, filters, PDF extraction/preview, location controls, launch/settings and update verification. The low-memory check verifies oversized PDFs remain searchable by filename and extracted text stays bounded.
- Production and full dependency audits: zero known advisories after the documented build-tool patches.
- Packaged original-app interface/PDF/About checks were run against the preview binary. No clean Windows installation/upgrade/uninstall qualification was performed.
- The available VirtualBox inventory contained only an Ubuntu VM. No Windows 7/8/10 test VMs were available.
- A single synthetic 1,000-short-PDF desktop run in low-memory mode measured about 5.53 seconds to the test harness's interface-ready check, 2.44 seconds to find a filename while indexing, a 39.5 ms maximum renderer timer gap, and a 548.65 MB sampled sum of Electron process working sets. Working-set sums can double-count shared pages. This is not a 2 GB machine test, not a dropped-frame guarantee, and not a universal startup-speed claim.
- The worker-only synthetic run measured about 4.09 seconds to index, 0.74 seconds to rescan unchanged files, and 3.58 ms median / 4.57 ms p95 search. It is separate from whole-app RAM and UI measurements.
- The preview installer is approximately 140 MiB. Google Drive's large-file confirmation and quota behavior must be validated with the actual public release artifact before enabling automatic updates. The updater currently rejects confirmation/sign-in HTML rather than executing it.

Local preview: `release/preview-1.0.0/PowerSearch-Setup-1.0.0-Preview.exe` (146,848,750 bytes). SHA-256: `9DC5D918B392647ECDA5E564E3B23B5EAA66F1852AE332592FFEC43822C45D58`. Authenticode: `NotSigned`. This installer is a Windows 10/11 test artifact, not a qualified Windows 7/8 release.

Both app and installer PE manifests request `asInvoker`. Both contain seven icon images (16, 24, 32, 48, 64, 128 and 256 px). The original 256 px PNG design is byte-for-byte unchanged. These resource checks do not qualify Windows 7/8 runtime support.
