# Implementation and evaluation

Power Search targets Windows x64. The existing Electron architecture was retained. Ctrl+Space, tray operation, file search, persistent page-aware PDF extraction, semantic search, summary selection and grounded document conversations already existed when this specification was applied.

## Components

| Component | Implementation |
| --- | --- |
| Desktop shell, permission checks, shortcut, file opening | `src/main.cjs`, `src/pdf-open.cjs` |
| Sandboxed interface and limited IPC bridge | `src/ui/`, `src/preload.cjs` |
| Background indexing, retrieval and model operations | `src/worker.mjs`, `src/indexer.mjs` |
| Persistent document, page passage, vector and model storage | `src/store.mjs`, SQLite |
| Keyword, exact phrase, filename, path and cosine ranking | `src/search.mjs` |
| Grounded Q&A scopes, evidence selection and citation validation | `src/grounding.mjs`, `src/ai.mjs` |
| Raster validation, resizing, vision concepts, semantic image fallback | `src/image-search.mjs` |
| Safe page raster preview | `src/pdf-preview.mjs` |
| Validated preferences and centralized theme tokens | `src/settings.cjs`, `src/ui/themes.css` |

Indexing discovers permitted files first, making filenames available during extraction. The extraction pass reports completed documents, total documents and percentage. Unchanged size/timestamp pairs reuse PDF text and compatible embeddings. Corrupt, encrypted, oversized and textless PDFs retain searchable metadata and visible extraction issues. Cancellation preserves completed work and does not prune unseen files. Search never opens or reparses PDFs; only explicit previews, extraction and visual indexing do that.

All/Local Search honor content preferences; explicit filename/content filters override them. Deep PDF and Image use document content. Deep PDF weights compatible semantic similarities more heavily. The worker ranks loaded SQLite passages using exact cosine comparison; it is not an approximate nearest-neighbor database. Large numbers of long PDFs or high-dimensional vectors may need a dedicated vector index and separate extraction processes.

The image path accepts one PNG/JPEG/WebP, validates bytes, limits size, normalizes the raster, and calls a local vision model. Model-derived concepts search PDF passages and optionally indexed visual descriptions. Uploaded images remain in session memory. Visual descriptions, their page numbers and optional text embeddings persist in SQLite. The implementation uses **semantic vision fallback**, not direct pixel/visual embedding similarity. Relevance labels are ranking heuristics, not calibrated probabilities. Visual indexing transcribes scanned pages through the vision model; a dedicated OCR engine and automatic OCR pipeline remain TODO.

Electron isolates the renderer from Node and the filesystem. IPC validates indexed roots before opening, previewing, summarizing or revealing files. Executables, scripts and shortcuts can be revealed but cannot be launched from search. PDF.js JavaScript evaluation is disabled. Prompts treat document text and images as untrusted data. Ollama requests are loopback-only, reject redirects and cloud model names, and use bounded context. Run a trusted local Ollama service with installed local models; a service can itself be configured to proxy requests, which this app cannot inspect.

## Reproducible evaluation

Run:

```powershell
pnpm test
node scripts/benchmark.mjs
node scripts/benchmark-desktop.mjs
# Requires installed Ollama embedding model:
node scripts/benchmark.mjs --semantic
```

`POWER_SEARCH_BENCH_COUNT` changes the default 5,000 PDFs. `POWER_SEARCH_EMBED_MODEL` changes the benchmark embedding model. Each run uses a fresh directory under `.test-data/benchmark-TIMESTAMP/` and preserves PDFs, SQLite storage, metrics and a human-rating CSV. Latest reports are `.test-data/benchmark-latest.json` and `.test-data/benchmark-desktop-latest.json`.

`docs/evaluation-dataset.json` supplies known relevant files and physical page numbers, exact-word queries, paraphrases and a missing-information query. Compare `keywordParaphrase` against `semantic` for identical queries. Metrics include precision@5 (missing slots count as nonrelevant), recall@5, reciprocal rank, nDCG@5 and abstention. Exact-word keyword queries are a separate baseline. No semantic scores are generated unless a real local embedding model is available. The dataset is a small reproducible starting point; extend it with human relevance judgments for real course PDFs before making academic claims.

The benchmark records indexing and unchanged-rescan time, 100 search samples (median, p95 and max), sampled process RSS, CPU time and SQLite database size. The desktop benchmark additionally measures basic file search during indexing and renderer timer gaps. Its result timing includes discovery, debounce, IPC and rendering. Synthetic PDFs contain one or two short pages; the result does not establish performance for thousands of long scanned textbooks.

Fill `human-ratings.csv` after inspecting real answers and their source passages to measure correctness, hallucinations and satisfaction. Empty ratings are intentionally left empty. Vision/LLM quality, real vector database growth and long-document performance cannot be inferred from stub-server protocol tests.

## Current verification

The 25-test suite covers existing file/PDF/AI behavior plus real raster handling, local vision protocol, PDF page rendering, image drag-and-drop, suggestion completion from indexed text, disabled-root isolation, keyboard multi-selection, selected-only AI scope, settings persistence, and blocked executable opening. AI protocol tests use a local server with controlled responses; they do not validate a live model's interpretation.

The final 5,000-PDF run produced 5,001 passages: 5.49 seconds indexing, 1.37 seconds unchanged rescan, zero repeated PDF extractions, 9.44 ms median / 11.46 ms p95 search, approximately 298 MB sampled peak RSS, and 3.60 MB SQLite storage. Timing is machine-dependent and includes no real embedding generation. Live Ollama was unavailable during verification; semantic/vision/summary quality and satisfaction remain unverified.

The separate Electron run returned a filename match in 272 ms while indexing was still running, including discovery, debounce, IPC and rendering. The largest sampled renderer timer gap was 64 ms. These are single-run measurements on this machine.
