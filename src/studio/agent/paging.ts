/** The first events of one kind. What is over already takes no place away from what is not. */
export async function first<Row, Event>(limit: number, read: (count: number, skip: number) => Promise<Row[]>, tell: (rows: Row[]) => Event[] | Promise<Event[]>) {
  const events: Event[] = [], count = Math.max(limit, 100)
  for (let skip = 0; events.length < limit; skip += count) {
    const rows = await read(count, skip)
    events.push(...await tell(rows))
    if (rows.length < count) break
  }
  return events.slice(0, limit)
}

/** Reads once, and only when somebody asks. */
export function once<T>(read: () => Promise<T>) {
  let found: Promise<T> | undefined
  return () => found ??= read()
}
