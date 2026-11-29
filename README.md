# rc505mk2-editor

Edit the settings files of a BOSS RC-505mkII (ROLAND/DATA/MEMORY*.RC0) in the browser.

## Use

1. Open index.html in Chrome (double-click it, or file:///.../index.html). No server is needed.
2. Stop the unit and connect it with MENU > USB > STORAGE.
3. Click "Open folder" and pick the ROLAND (or DATA) folder of the unit.
4. Edit, then "Save". Each changed memory is written over its older copy (A/B) with count + 1.

Read-only preview of a backup (needs the local server, because a file page cannot fetch files):
`python tools/serve.py 8002`, then `http://localhost:8002/?demo=/local/backup-20260128/DATA`

## File format (observed; Roland does not document it)

- Two copies per memory (A/B). The unit uses the one with the higher `<count>` (4-digit hex at the end).
- Each save writes count + 1 over the older copy. A always has an odd count, B an even one.
- Value tags are `<A>`, `<B>`, ... and `<#>`. An XML parser rejects the files, so src/rc0.js reads them.
- MASTER A = tempo x 10. MASTER B = samples per 4/4 measure (44100 x 240 x 10 / A).

## Test

```sh
node test/rc0.test.mjs <DATA folder>
```

## Sources

- FX type numbers, parameter names and value tables: [rc505mk2-mcp](https://github.com/hysteve/rc505mk2-mcp) (MIT, Copyright (c) 2026 Steve Mason).
  `python -I tools/gen_fxdefs.py <rc505mk2-mcp>` writes src/fxdefs.js. It reads the sources as text and runs none of them.
- Parameter order: BOSS RC-505mkII Parameter Guide.
- Settings (cog) icon: path from [Lucide](https://lucide.dev) (ISC).
- Colours: [Catppuccin](https://catppuccin.com) (MIT) — Latte (light) and Frappé (dark).
- Fonts: [Atkinson Hyperlegible Next](https://github.com/googlefonts/atkinson-hyperlegible-next) (Braille Institute, SIL Open Font License 1.1), latin subset woff2 from Fontsource, in src/fonts with their licenses. The ♯ ♭ signs come from [Noto Sans Symbols](https://github.com/notofonts/symbols) (SIL OFL 1.1), also in src/fonts.

## License

MIT, Copyright (c) 2026 Yudai Kobayashi. See LICENSE. Third-party parts keep their own licenses (listed above and in src/fonts).
