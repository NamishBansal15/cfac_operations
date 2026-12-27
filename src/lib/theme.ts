import { useState } from 'react'

export type Theme = 'auto' | 'light' | 'dark'
const KEY = 'clicks-theme'
const device = window.matchMedia('(prefers-color-scheme: dark)')

function saved(): Theme {
  try {
    const value = localStorage.getItem(KEY)
    return value === 'light' || value === 'dark' ? value : 'auto'
  } catch {
    return 'auto' // Some private windows block storage.
  }
}

let chosen = saved()

function show() {
  const dark = chosen === 'dark' || (chosen === 'auto' && device.matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#4f2e38' : '#ffc2c2')
}

/** Runs once, before anything is drawn, so the wrong theme never flashes. */
export function startTheme() {
  show()
  device.addEventListener('change', show)
}

/** The choice is kept on this device only. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState(chosen)
  return [theme, (next) => {
    chosen = next
    try {
      localStorage.setItem(KEY, next)
    } catch { /* It still applies until the page closes. */ }
    show()
    setTheme(next)
  }]
}
