// Treat each lane's ideal hit-target width as a request. Extra space comes
// from quieter days; all three rows use the same tracks, including during resize.
export function fitDayWidths(requests: number[], available: number) {
  if (!requests.length) return []
  const budget = Math.max(available, requests.length)
  const average = budget / requests.length
  const floor = Math.min(32, average * 0.68)
  const result = requests.map(() => average)
  const order = requests.map((_, i) => i).sort((a, b) => requests[b] - requests[a])
  let space = budget
  for (const [index, day] of order.entries()) {
    const left = order.length - index
    const even = space / left
    // Preserve full-size controls when possible. Under pressure, share the
    // remaining width between concurrent entries instead of widening the page.
    const desired = requests[day]
    const rest = order.slice(index + 1)
    const reserve = rest.reduce((sum, i) => sum + Math.max(floor, requests[i]), 0)
    const width =
      desired + reserve <= space || desired <= even
        ? Math.max(even, desired)
        : Math.max(
            even,
            floor + ((space - left * floor) * (desired - floor)) / (desired + reserve - left * floor),
          )
    result[day] = width
    space -= width
  }
  return result
}
