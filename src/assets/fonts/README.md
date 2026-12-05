# Geist Sans fonts

The unmodified regular Geist Sans variable webfont from the official Vercel Geist release [v1.7.2](https://github.com/vercel/geist-font/releases/tag/v1.7.2).

- Archive: https://github.com/vercel/geist-font/releases/download/v1.7.2/geist-font-v1.7.2.zip
- Archive SHA-256: `7fc800d2ac6b92844895196e5041aca55d814c15db70c44f79b3b83ab82b04e2`
- License: SIL Open Font License 1.1; see [OFL.txt](./OFL.txt).
- Source: `geist-font/Geist/webfonts/Geist[wght].woff2` -> `Geist-Variable.woff2`

The font uses the family name **Geist**, with a variable `wght` axis from **100 to 900** (default 400). Its embedded font version is **Version 1.800**. The release tag and internal font version follow the upstream project's separate numbering. The app uses regular text only, so an italic font is not bundled.

## Glyph verification

Verified Unicode cmap mappings in the matching regular variable TTF file from the same checksum-verified official archive using Python's standard library. All tested characters have nonzero glyph mappings:

- English printable ASCII (95 characters).
- Complete Russian alphabet in both cases, including U+0401/U+0451 (Yo), 66 letters.
- Spanish accented letters, n with tilde, u with diaeresis, and inverted punctuation (16 characters).
- French accented letters and AE/OE ligatures in both cases (32 characters).
- German umlauts and sharp S in both cases (8 characters).
- Combining grave, acute, circumflex, tilde, diaeresis and cedilla (6 marks).

## Bundled files

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `Geist-Variable.woff2` | 69652 | `a369fcf5628ea2aa4e1b9e2ec6a5b3624e365bda588e1f0f2f12b564f728fbb8` |
