import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'

export const gatedD1 = (database: D1Database, match: (query: string) => boolean) => {
  const started = Promise.withResolvers<void>()
  const released = Promise.withResolvers<void>()
  let held = false

  const wait = async (query: string) => {
    if (held || !match(query)) return

    held = true
    started.resolve()
    await released.promise
  }

  class Statement implements D1PreparedStatement {
    constructor(
      readonly underlying: D1PreparedStatement,
      readonly query: string,
    ) {}
    bind(...values: Parameters<D1PreparedStatement['bind']>): D1PreparedStatement {
      return new Statement(this.underlying.bind(...values), this.query)
    }
    async first<T = unknown>(column?: string): Promise<T | null> {
      await wait(this.query)

      return column === undefined ? this.underlying.first<T>() : this.underlying.first<T>(column)
    }
    async run<T = unknown>() {
      await wait(this.query)

      return this.underlying.run<T>()
    }
    async all<T = unknown>() {
      await wait(this.query)

      return this.underlying.all<T>()
    }
    raw<T = Array<unknown>>(options: { columnNames: true }): Promise<[Array<string>, ...Array<T>]>
    raw<T = Array<unknown>>(options?: { columnNames?: false }): Promise<Array<T>>
    raw<T = Array<unknown>>(options?: {
      columnNames?: boolean
    }): Promise<Array<T> | [Array<string>, ...Array<T>]> {
      if (options?.columnNames)
        return wait(this.query).then(() => this.underlying.raw<T>({ columnNames: true }))

      return wait(this.query).then(() => this.underlying.raw<T>())
    }
  }

  const gated: D1Database = {
    prepare: (query) => new Statement(database.prepare(query), query),
    batch: async <T>(statements: Array<D1PreparedStatement>) => {
      for (const statement of statements) {
        if (held) break

        if (statement instanceof Statement) await wait(statement.query)
      }

      return database.batch<T>(
        statements.map((statement) =>
          statement instanceof Statement ? statement.underlying : statement,
        ),
      )
    },
    exec: (query) => database.exec(query),
    withSession: (constraint) => database.withSession(constraint),
    dump: () => database.dump(),
  }

  return {
    database: gated,
    started: started.promise,
    release: () => released.resolve(),
  }
}
