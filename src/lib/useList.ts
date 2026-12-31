import { useCallback, useEffect, useState } from 'react'

/** Loads something when the page opens, and again whenever load() is called. */
export function useList<T>(read: () => Promise<T>) {
  const [data, setData] = useState<T>()
  const [failed, setFailed] = useState(false)
  // The first reader is kept, so a new function on each render doesn't start a new load.
  const [reader] = useState(() => read)
  const load = useCallback(async () => {
    try {
      setData(await reader())
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [reader])
  useEffect(() => void load(), [load])
  return { data, failed, load }
}

/** Gives the rows, or throws so useList can show that it failed. */
export function rowsOf<T>({ data, error }: { data: unknown; error: unknown }): T {
  if (error) throw error
  return data as T
}

/** Sorts rows into groups, in the order each group first appears. */
export function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) groups.set(key(row), [...(groups.get(key(row)) ?? []), row])
  return groups
}
