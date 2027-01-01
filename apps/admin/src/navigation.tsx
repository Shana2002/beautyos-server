import { useEffect, useEffectEvent, useRef, type ReactNode } from 'react'
import { Link, useBlocker, useLocation, useMatches, type RouteObject } from 'react-router'
import { salonDay, topics } from '@beautyos/shared'
import { operatorPaths, salonPaths, staffPaths } from '../../../packages/shared/src/webRoutes'
import type { ReportLink } from './Reports'

export { operatorPaths, salonPaths, staffPaths }
export type Section = keyof typeof salonPaths

// The parent owns authentication and the shell. Its existing content switch consumes
// the matched child ID, so navigation never remounts the session or the sidebar.
export function webRoutes(
  paths: typeof salonPaths | typeof operatorPaths,
  element: ReactNode,
): RouteObject[] {
  return [
    {
      element,
      children: [
        ...Object.entries(paths).map(([id, path]) => ({
          id,
          path,
          caseSensitive: true,
          element: null,
        })),
        ...['/', '/welcome', '/index.html'].map((path) => ({ path, element: null })),
      ],
    },
  ]
}

export function usePage<T extends string>(paths: Record<T, string>): T | undefined {
  const { id } = useMatches().at(-1)!
  return Object.hasOwn(paths, id) ? (id as T) : undefined
}

// Keep Space activation from the original buttons, alongside native link gestures.
export function Destination({
  to,
  children,
  current,
  onVisit,
  className = '',
  ...attributes
}: {
  to: string
  children: ReactNode
  current?: boolean
  onVisit?: (anchor: HTMLAnchorElement) => void
  className?: string
}) {
  const location = useLocation()
  return (
    <Link
      {...attributes}
      className={('destination ' + className).trim()}
      aria-current={current ? 'page' : undefined}
      to={to}
      onKeyDown={(event) => {
        if (event.key === ' ') {
          event.preventDefault()
          if (!event.repeat) event.currentTarget.click()
        }
      }}
      onClick={(event) => {
        if (event.button || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
        if (onVisit || to === location.pathname + location.search) event.preventDefault()
        onVisit?.(event.currentTarget)
      }}
    >
      {children}
    </Link>
  )
}

export function salonURL(section: Section, link: ReportLink = {}) {
  const params = new URLSearchParams()
  if (link.day) params.set('day', link.day)
  if (link.monthly) params.set('period', 'monthly')
  if (link.topic && link.topic !== 'Summary') params.set('topic', link.topic)
  if (link.record) params.set('record', link.record)
  return salonPaths[section] + (params.size ? '?' + params : '')
}

// Keep safe anchors and equivalent query encodings in place without accepting extra parameters.
export function matchesDestination(
  location: Pick<Location, 'pathname' | 'search' | 'hash'>,
  target: string,
) {
  const [path, search] = target.split('?')
  if (location.pathname !== path || (location.hash && !/^#[\w.-]+$/.test(location.hash)))
    return false
  const actual = new URLSearchParams(location.search)
  const expected = new URLSearchParams(search)
  return (
    actual.size === expected.size &&
    [...expected].every(([key, value]) => actual.get(key) === value)
  )
}

export function readTarget(section: Section, search: string): ReportLink {
  const params = new URLSearchParams(search)
  const target: ReportLink = {}
  const day = params.get('day')
  if (
    day &&
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    day >= '0001-01-01' &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day &&
    (section === 'Appointments' ||
      (['Overview', 'Reports', 'Cash & bank'].includes(section) && day <= salonDay()))
  ) {
    target.day = day
  }
  if (section === 'Reports') {
    if (params.get('period') === 'monthly') target.monthly = true
    target.topic = topics.find((topic) => topic === params.get('topic'))
  }
  const record = params.get('record')
  if (
    (section === 'Bills & payments' || section === 'Expenses') &&
    record &&
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(record)
  )
    target.record = record.toLowerCase()
  return target
}

// A blocked traversal must leave the pending request, screen and URL together.
export function usePostingGuard(pending: boolean, modal = false) {
  const blocker = useBlocker(
    ({ historyAction, nextLocation }) =>
      pending &&
      !(historyAction === 'REPLACE' && nextLocation.pathname === '/') &&
      (!modal || historyAction === 'POP'),
  )
  useEffect(() => {
    if (blocker.state === 'blocked') blocker.reset()
  }, [blocker])
}

// A host-only cookie can be replaced by sign-in in another tab. Send no identity,
// credentials or draft data, and never sign out the replacing session.
export function useSessionBoundary(active: boolean, leave: () => void) {
  const channel = useRef<BroadcastChannel | null>(null)
  const detach = useEffectEvent(() => {
    if (active) leave()
  })
  useEffect(() => {
    if (!('BroadcastChannel' in window)) return
    const changes = new BroadcastChannel('beautyos-session')
    channel.current = changes
    changes.onmessage = () => detach()
    return () => {
      changes.close()
      channel.current = null
    }
  }, [])
  useEffect(() => {
    if (!active) return
    // A browser restoring an entire document bypasses the usual sign-in gate.
    function hide(event: PageTransitionEvent) {
      if (event.persisted) document.documentElement.hidden = true
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload()
    }
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', restore)
    }
  }, [active])
  return () => channel.current?.postMessage('changed')
}
