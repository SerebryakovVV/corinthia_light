import { useLayoutEffect, useRef } from "react"

export function useGrowingTextarea(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useLayoutEffect(() => {
    const input = ref.current
    if (!input) return
    input.style.height = "auto"
    input.style.height = `${input.scrollHeight}px`
  }, [value])

  useLayoutEffect(() => {
    const input = ref.current
    if (!input) return
    const resize = () => {
      input.style.height = "auto"
      input.style.height = `${input.scrollHeight}px`
    }
    let width = 0
    const observer = new ResizeObserver(entries => {
      const nextWidth = entries[0]?.contentRect.width
      if (nextWidth === width) return
      width = nextWidth ?? 0
      resize()
    })
    observer.observe(input)
    document.fonts.addEventListener("loadingdone", resize)
    return () => {
      observer.disconnect()
      document.fonts.removeEventListener("loadingdone", resize)
    }
  }, [])

  return ref
}
