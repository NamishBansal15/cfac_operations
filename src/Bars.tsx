/** A plain bar chart. Every bar has its label and number beside it, so it also works as a table. */
export function Bars({ rows, show = (n) => n.toLocaleString('en-US') }: { rows: [label: string, value: number][]; show?: (n: number) => string }) {
  const most = Math.max(...rows.map(([, n]) => n), 1)
  return (
    <ul className="bars">
      {rows.map(([label, n]) => (
        <li key={label}><span>{label}</span><i aria-hidden="true" style={{ width: `${(n / most) * 100}%` }} /><b>{show(n)}</b></li>
      ))}
    </ul>
  )
}
const month = new Intl.DateTimeFormat('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
export const monthName = (key: string) => month.format(new Date(`${key}-15T12:00:00Z`))
