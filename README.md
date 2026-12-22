# Power Search

Power Search is a Windows desktop launcher from AVI'S HOME for searching local file and folder names, paths, and supported document text. Press Ctrl+Space to show or hide it. Search is performed on your computer; this release has one search mode and no AI or image-based search interface.

## Getting started

Run the Windows setup executable and follow its instructions. Open Power Search, click the search field, and choose **Search all this PC** or **Choose folders**. The first scan may take time; results appear while the index is built. Files that are inaccessible or excluded may not appear. A configurable shortcut, appearance, and location controls are in Settings (gear icon or Ctrl+,).

Type a filename, folder name, path, or text found in a supported file. Use the file-type selector to narrow results to audio, video, documents, PDFs, presentations, or images. The filter narrows search results; it does not restrict what is indexed. Search the content of text-based PDFs and supported text/code files. Office documents, audio, video and images are searchable by name/path, not by their contents. Scanned or image-only PDFs and password-protected PDFs are not text-searchable without an accessible text version. PDF text extraction is limited to 100 MB per file and text files to less than 1 MB. The default result limit is 60 and can be changed in Settings.

Use the up and down arrows to select a result, Enter to open it, and Escape to hide the window. Some executable files and shortcuts cannot be launched directly from search; use Show in folder. The app continues in the tray until you select Quit. Clearing the search returns to the compact bar. Search locations and indexing controls are available in Settings, including pause, refresh and clear index.

## Privacy and support

The index and preferences are stored locally in `%APPDATA%\power-search-bar`. The index can contain paths, metadata and extracted document text and is not encrypted by the application. Uninstalling the application does not necessarily remove this data. See [Privacy Policy](docs/PRIVACY.md) for details and deletion instructions. Contact AVI'S HOME at microworker0624@gmail.com; the Settings screen includes an Email support button.

## Installation and updates

The Windows setup is intended for 64-bit Windows. It does not require the user to install Node.js or an AI model. Releases are distributed as full installers; **automatic updates are not implemented**. Obtain new versions from the publisher's verified release page when one has been established. Do not describe the test build as signed unless its signature has been verified. See [Release Plan](docs/RELEASE_PLAN.md).

## Developer checks

Use Node.js 24 and pnpm. Install with `pnpm install --frozen-lockfile --dangerously-allow-all-builds` (Electron needs its runtime download), run `pnpm test`, then `pnpm dist`. Builds and dependencies require internet access on the first run. `pnpm test` runs the maintained single-search checks; older AI/image and former interface tests remain in the repository as historical tests and are not evidence for the current UI. See [Release Plan](docs/RELEASE_PLAN.md) for remaining release checks.

The Electron main process manages the window, tray and file access. A background worker indexes and searches files; the sandboxed interface has a limited bridge. PDF.js extracts document text, and SQLite stores the local index. See [Third-party notices](docs/THIRD_PARTY_NOTICES.md).
