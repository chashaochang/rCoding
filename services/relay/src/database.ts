import {
  Pool,
  type PoolConfig,
  type QueryResultRow,
} from "pg";

export interface RelaySqlQueryResult<
  Row extends QueryResultRow = QueryResultRow,
> {
  rows: Row[];
  rowCount: number;
}

export interface RelaySqlExecutor {
  query<Row extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<RelaySqlQueryResult<Row>>;
}

export interface RelaySqlTransaction extends RelaySqlExecutor {}

export interface RelaySqlClient extends RelaySqlExecutor {
  verifyConnection(): Promise<void>;
  transaction<T>(
    run: (transaction: RelaySqlTransaction) => Promise<T>,
  ): Promise<T>;
  close(): Promise<void>;
}

export interface RelayPoolClientLike extends RelaySqlExecutor {
  release(): void;
}

export interface RelayPoolLike extends RelaySqlExecutor {
  connect(): Promise<RelayPoolClientLike>;
  end(): Promise<void>;
}

export interface CreateRelayDatabaseOptions {
  connectionString: string;
  max: number;
  ssl: false | { rejectUnauthorized: boolean };
}

export type RelayPoolFactory = (
  config: PoolConfig,
) => RelayPoolLike;

export function createRelayDatabase(
  options: CreateRelayDatabaseOptions,
  poolFactory: RelayPoolFactory = (config) => new Pool(config),
): RelaySqlClient {
  const pool = poolFactory({
    connectionString: options.connectionString,
    max: options.max,
    ssl: options.ssl,
    allowExitOnIdle: true,
  });

  return {
    query: (text, values) => runQuery(pool, text, values),
    verifyConnection: async () => {
      await runQuery(pool, "SELECT 1");
    },
    transaction: async <T>(
      run: (transaction: RelaySqlTransaction) => Promise<T>,
    ): Promise<T> => {
      const client = await pool.connect();
      try {
        await runQuery(client, "BEGIN");
        const result = await run({
          query: (text, values) => runQuery(client, text, values),
        });
        await runQuery(client, "COMMIT");
        return result;
      } catch (error) {
        try {
          await runQuery(client, "ROLLBACK");
        } catch {
          // 保留原始事务错误，回滚失败由连接池在释放连接时处理。
        }
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function runQuery<Row extends QueryResultRow = QueryResultRow>(
  executor: RelaySqlExecutor,
  text: string,
  values?: readonly unknown[],
): Promise<RelaySqlQueryResult<Row>> {
  const result = await executor.query<Row>(text, values ? [...values] : undefined);
  return {
    rows: result.rows,
    rowCount: result.rowCount ?? 0,
  };
}
