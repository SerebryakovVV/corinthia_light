/** List previews keep the first line; the editor always keeps the original text. */
export function taskPreview(text: string): string {
  const lines = text.trim().split(/\r\n?|\n/)
  return lines[0].trimEnd() + (lines.length > 1 ? "…" : "")
}
