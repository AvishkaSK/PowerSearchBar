# Publisher update workflow

V1.0 is prepared as a draft for Windows 10/11 x64 with the original interface. Publication and feed activation are pending the complete release upload. See [release details](V1_RELEASE_STATUS.md).

The `PowerSearch` Drive folder is [here](https://drive.google.com/drive/folders/1UpNQ_koT8nyV0fmMUlggLMlhcmET4Q_J). It is intended to contain public release artifacts only. Never upload signing keys, private files, user indexes, credentials or backups there.

## Trust and setup

The app uses the established Node.js Ed25519 verification API and a publisher public key embedded through `src/update-config.json`. The corresponding private key is stored locally at `.release-keys/update-private.pem`, excluded from Git and packaging. Back it up privately. Do not run the initialization command again or casually rotate this key: existing installed copies trust the existing public key.

The stable `latest.json` file ID is `1DH4oO7ZAC8RF2Kgh11NPwM4ObMkdgV-F`, configured before building the public installer. Prepare and verify final bytes privately, then publish the signed manifest last. Keep this file ID unchanged for later releases.

## Publish a later version

1. Increase the three-part version in `package.json`, keep the application ID unchanged, test the app and build its per-user installer. Versions after 1.0.0 must increase, such as 1.0.1.
2. Sign the Windows installer with the publisher's trusted Authenticode identity when available. The manifest signature is separate from Windows code signing.
3. Upload the completed versioned installer to the public `PowerSearch` folder. Verify anonymous download and record its actual file ID. The app uses Google's user-content download endpoint with download confirmation. Google may still impose sign-in or quota limits; the app reports these rather than installing an HTML page.
4. Run `node scripts/update-release.mjs manifest "path/to/PowerSearch-Setup-1.0.1.exe" "DRIVE_INSTALLER_FILE_ID"`. This writes `release/latest.json`, containing the exact version, installer file ID, byte length, SHA-256 and publisher signature.
5. Replace the bytes of the **existing** stable `latest.json` Drive file. Keep its file ID unchanged; do not create a new same-name file and delete the old one. Publish the manifest last so users never see an installer that is not uploaded yet.
6. Verify the public manifest signature, download hash and upgrade path from the previous released version before announcing the release.

Uploading an arbitrary EXE alone does not authorize an update. The signed manifest is required. No Google account password, OAuth token or publisher private key belongs in the distributed application.

## User experience

In a packaged app with the feed enabled, automatic checks run shortly after startup and every six hours. Verified updates download in the background. They install on quit if the automatic-update option is enabled; the user can also choose Restart and install. Search/index data stays in the existing application-data directory. The user can disable automatic updates in Settings.

Downloads are streamed and size-bounded, accept only Google Drive download hosts, reject HTML confirmation pages, verify signatures before trusting update metadata, and recheck the downloaded installer's hash before execution. Failed checks show a readable status. Updating while offline leaves local search available.

## Multipart Drive storage

For large installers, run `node scripts/split-update.mjs "installer.exe" "release/update-parts"`. Upload the generated 8 MiB files to a private versioned staging folder. Record each returned Drive file ID together with its size and SHA-256 in an uploaded-parts JSON array. Run `node scripts/update-release.mjs manifest-parts "installer.exe" "uploaded-parts.json"`. Validate the resulting manifest locally. Move the complete versioned data folder into the public PowerSearch folder, then publish the final signed latest.json bytes last.

The app verifies the publisher signature, every part hash and the final reconstructed installer hash. It streams parts into one normal installer without asking users to join files. Keep all part files for a published version available. The full installer remains the manual GitHub download.
