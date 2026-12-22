# Power Search V1.0 release status

V1.0 remains a **draft for Windows 10/11 x64**, retaining the original Power Search interface and features. Windows 7/8/8.1 are **not supported** by this release. The native UI experiment remains archived on a separate branch and is not the released product.

## Included

- Original compact search interface, filters and PDF/text search.
- PowerSearch startup animation, About, license and third-party notices.
- Folder access and background/tray controls, with low-memory indexing limits.
- Folder removal/disable now cancels active indexing safely before saving permissions and pruning the index. Original files are retained.
- Opaque, readable dropdown option colors in dark and light themes.
- Per-user installer with standard Windows icon sizes and no requested administrator elevation.
- Signed Google Drive update feed, streamed multipart downloads, per-part and complete-installer SHA-256 verification and installation on quit.

## Validation and limits

The maintained source suite passed 27 checks, including both reported UI issues. Production and full dependency audits reported zero known advisories after build-tool patches. Packaged-app checks are run on the final installer bundle before publication.

Tests were performed on the Windows 11 development machine. Clean Windows 10 install/upgrade/uninstall qualification, older Windows compatibility and real 2 GB RAM hardware testing have not been completed. The available VirtualBox inventory contains only Ubuntu. No zero-lag or zero-dropped-frame guarantee is made.

The app and installer request `asInvoker` and include 16, 24, 32, 48, 64, 128 and 256 px icons. The existing icon design is unchanged. Both binaries are **unsigned** because no trusted Windows Authenticode certificate is configured; update-manifest signatures are a separate protection.

A previous synthetic 1,000-short-PDF run in low-memory mode measured 5.53 s to the test harness's interface-ready check, 2.44 s filename search during indexing, a 39.5 ms maximum renderer timer gap and a 548.65 MB sampled sum of Electron process working sets. Shared memory can be double-counted. These are single development-machine measurements, not 2 GB hardware results or universal speed claims.

## Updates

The prepared public release folder is [PowerSearch on Google Drive](https://drive.google.com/drive/folders/1UpNQ_koT8nyV0fmMUlggLMlhcmET4Q_J), owned by the publisher's avishkautube21@gmail.com account. The stable manifest file ID is embedded before building. Public activation is pending a complete upload. The installer transfer failed with GitHub HTTP 408 after 5.6 MB in about 219 seconds; Drive file materialization also timed out. Only partial update-data files exist in private staging. No placeholder manifest or incomplete update feed has been published.

Publisher keys remain local in the ignored .release-keys directory. They are excluded from the app, Git history and downloads. See [publishing instructions](UPDATE_PUBLISHING.md) for later updates; uploading an arbitrary EXE without its signed manifest does not authorize an update.

## Downloads

The publisher-owned [GitHub draft](https://github.com/AvishkaSK/PowerSearchBar/releases/tag/untagged-45d594b234a0ef0fc8c4) contains prepared release notes. No installer asset has been successfully uploaded. The draft is not a public download. The local public build is in release/public-1.0.0. Experimental and preview builds are not the public download.

The local installer includes the reported folder-removal and dropdown-color fixes. SHA-256: `66099d1a8b613f46e1cd273adccc3a073e68aac92e4374ad0aadd9b172dceb8e`. Size: 146,849,681 bytes. Packaged UI checks passed 6/6 before the multipart addition; multipart reconstruction checks passed separately.
