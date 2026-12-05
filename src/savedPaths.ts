import type { DbPath } from "./store"

export const MAX_SAVED_PATHS = 10
export const savedPathColors = [
  "#729bd1", "#82ad91", "#d3a071", "#ad8fca", "#ca858c",
  "#71aaaa", "#b4ab65", "#8290b8", "#c08da9", "#9fa577"
] as const

export function savedPathEndpoint(path: DbPath): number | null {
  return path.value[path.value.length - 1] ?? null
}

// The endpoint identifies a saved route even after its ancestors are moved.
export function isCurrentSavedPath(path: DbPath, activePath: readonly (number | null)[]): boolean {
  return savedPathEndpoint(path) === (activePath[activePath.length - 1] ?? null)
}

type ShortcutEvent = Pick<KeyboardEvent, "code" | "key" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey" | "isComposing">
export type SavedPathShortcut = { action: "save" | "delete" } | { action: "open", index: number }

export function savedPathShortcut(event: ShortcutEvent): SavedPathShortcut | null {
  if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.isComposing) return null
  // Physical key codes keep shortcuts working with Russian keyboard layouts.
  if (event.code === "KeyS" || event.key.toLowerCase() === "s") return { action: "save" }
  if (event.code === "KeyD" || event.key.toLowerCase() === "d") return { action: "delete" }
  const digit = /^Digit([0-9])$/.exec(event.code)?.[1] ?? (/^[0-9]$/.test(event.key) ? event.key : null)
  if (digit === null) return null
  return { action: "open", index: digit === "0" ? 9 : Number(digit) - 1 }
}
