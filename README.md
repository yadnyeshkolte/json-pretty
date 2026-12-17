# JSON Pretty

A JSON and JSON-logs formatter: **paste** text or **upload** a file, see it pretty-printed, and **download** the result.

**Live:** https://json-pretty.pages.dev

Most online formatters only take pasted text, or only take uploads. This one does both, and it also handles the messy log files you actually get from servers.

## Features

- **Paste** with the Paste button, Ctrl/Cmd+V, or by typing. Output updates as you go.
- **Upload** with the button or by dropping a file anywhere on the page: `.json`, `.jsonl`, `.ndjson`, `.log`, `.txt`, and **gzipped** files (`.gz`).
- **Download** the formatted result (`.json`, `.ndjson` or `.txt`, depending on what the output is), or copy it.
- **JSON Lines / NDJSON logs**: one JSON object per line is detected automatically. Each record is shown pretty, or they can be combined into one JSON array.
- **Log lines with JSON inside**, like `2026-12-17 09:14:07 WARN [worker-3] retrying {"jobId":"j-7781"}`. The JSON is formatted and the text around it is kept (shown dimmed). Plain text lines are kept as they are.
- **Exact numbers**: big integers such as 64-bit IDs (`12345678901234567890`) are not rounded the way `JSON.parse` rounds them. String escapes are kept as written.
- **Useful errors**: the line and column, a snippet with a caret, and plain-language hints (trailing commas, single quotes, unquoted keys, Python `True`/`None`, comments, and so on). "Show in input" jumps to the spot.
- **Text view** with syntax colours and line numbers, or a collapsible **tree view**. Click a key in the tree to copy its path (for example `$.user["my key"][0]`).
- 2 spaces, 4 spaces, tabs or minified, with optional **sorted keys**.
- **Large files**: inputs over 4 MB are formatted without being loaded into the editor, and large outputs use a windowed view that only draws visible lines. A 15 MB, 120k-line log formats in about half a second.
- Light and dark themes.

## Privacy

Everything runs in your browser. There is no backend, no analytics and no cookies. The site's Content-Security-Policy sets `connect-src 'none'`, so the page cannot send your data anywhere even by accident.

## Development

It is plain HTML, CSS and JavaScript with no build step and no dependencies.

```sh
python3 -m http.server 8787   # then open http://localhost:8787
```

## Deployment

The site is hosted on Cloudflare Pages as project `json-pretty`.

- Manual: `npx wrangler pages deploy . --project-name json-pretty --branch main`
- Automatic: `.github/workflows/deploy.yml` deploys every push to `main` once the repository has the secrets `CLOUDFLARE_API_TOKEN` (a token with the *Cloudflare Pages: Edit* permission) and `CLOUDFLARE_ACCOUNT_ID`.

## License

MIT
