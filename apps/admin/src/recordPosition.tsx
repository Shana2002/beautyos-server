import { useLayoutEffect, useRef, type ReactNode } from 'react'

// Keep the record anchored even if a refresh inserts or reorders earlier rows.
export function recordPosition(button: HTMLButtonElement) {
  const rows = [...document.querySelectorAll<HTMLButtonElement>('main button[data-record]')]
  // A bill can occur in both Issued bills and multiple Sales and credits lines.
  const matching = rows.filter((row) => row.dataset.record === button.dataset.record)
  return {
    id: button.dataset.record,
    occurrence: matching.indexOf(button),
    index: rows.indexOf(button),
    top: button.getBoundingClientRect().top,
  }
}

export type RecordPosition = ReturnType<typeof recordPosition>

export function useRecordReturn(
  ready: boolean,
  initial?: RecordPosition,
  revealPage?: (button: HTMLButtonElement) => boolean,
) {
  const pending = useRef(initial)
  useLayoutEffect(() => {
    const saved = pending.current
    if (!ready || !saved) return
    const rows = [...document.querySelectorAll<HTMLButtonElement>('main button[data-record]')]
    const matches = rows.filter((row) => row.dataset.record === saved.id)
    const button =
      matches[saved.occurrence] ?? matches[0] ?? rows[Math.min(saved.index, rows.length - 1)]
    // A new sale can move the original row across a page boundary during a drill-down.
    if (button && revealPage?.(button)) return
    pending.current = undefined
    if (!button) {
      document.querySelector('main')?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
      return
    }
    button.focus({ preventScroll: true })
    const rect = button.getBoundingClientRect()
    const inset = document.querySelector('.mobile-bar')?.getBoundingClientRect().bottom ?? 0
    const top = Math.max(inset + 6, Math.min(saved.top, window.innerHeight - rect.height - 6))
    window.scrollBy(0, rect.top - top)
  }, [ready, revealPage])
  return (button: HTMLButtonElement) => {
    pending.current = recordPosition(button)
  }
}

export function DetailHeading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }, [])
  return (
    <h1 ref={heading} tabIndex={-1}>
      {children}
    </h1>
  )
}
