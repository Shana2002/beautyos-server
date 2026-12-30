import { useEffect, useLayoutEffect, useRef } from 'react'
import { ArrowLeft, ArrowRight, Check } from 'lucide-react'

export const stops = [
  {
    page: 'Catalog',
    target: 'products',
    title: 'Explore your catalog',
    text: 'Switch to Products to see retail prices and stock. Switch back to Services for appointment durations.',
  },
  {
    page: 'Appointments',
    target: 'calendar',
    title: 'Plan a day',
    text: 'Choose a date to check staff availability and see who’s booked. Use New appointment to add a visit.',
  },
  {
    page: 'Overview',
    target: 'report',
    title: 'Check the day’s takings',
    text: 'Net sales and payments can differ when bills are unpaid. Select View report to follow the numbers.',
  },
  {
    page: 'Reports',
    target: 'monthly',
    title: 'Compare a full month',
    text: 'Select Monthly to see daily sales for the selected month. You can change the month at any time.',
  },
  {
    page: 'Reports',
    target: 'sales',
    title: 'Trace a sale to a bill',
    text: 'Select Sales to see issued bills. Once you’ve made a sale, open its receipt and use Back to Sales to return.',
  },
] as const

export function ProductTour({
  index,
  move,
  close,
}: {
  index: number
  move: (index: number) => void
  close: () => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const stop = stops[index]
  const last = index === stops.length - 1
  useLayoutEffect(() => {
    heading.current?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }, [index])
  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('dialog[open]')
      )
        return
      close()
    }
    document.addEventListener('keydown', dismiss)
    return () => document.removeEventListener('keydown', dismiss)
  }, [close])
  function point() {
    const control = document.querySelector<HTMLElement>('[data-guide="' + stop.target + '"]')
    control?.focus({ preventScroll: true })
    control?.scrollIntoView({ block: 'center' })
  }
  return (
    <section className="tour" aria-label="Product tour" data-stop={stop.target}>
      <div className="tour-heading">
        <h2 ref={heading} tabIndex={-1} aria-describedby="tour-progress tour-text">
          {stop.title}
        </h2>
        <span id="tour-progress">
          Tour · {index + 1} of {stops.length}
        </span>
      </div>
      <p id="tour-text">{stop.text}</p>
      <div className="tour-actions">
        {!last && (
          <button className="setup-exit" onClick={close}>
            Skip tour
          </button>
        )}
        <button className="setup-exit" onClick={point}>
          Show me
        </button>
        {index > 0 && (
          <button onClick={() => move(index - 1)}>
            <ArrowLeft size={16} /> Back
          </button>
        )}
        <button className="primary" onClick={() => (last ? close() : move(index + 1))}>
          {last ? (
            <>
              Finish tour <Check size={16} />
            </>
          ) : (
            <>
              Next <ArrowRight size={16} />
            </>
          )}
        </button>
      </div>
    </section>
  )
}
