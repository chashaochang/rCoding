import assert from "node:assert/strict";
import test from "node:test";
import {
  createRelayDatabase,
  type RelayPoolClientLike,
  type RelayPoolLike,
} from "./database.js";

class FakePoolClient implements RelayPoolClientLike {
  readonly queries: string[] = [];
  released = false;
  failOn = "";

  async query(text: string): Promise<{ rows: never[]; rowCount: number }> {
    this.queries.push(text);
    if (this.failOn && text === this.failOn) {
      throw new Error("query_failed");
    }
    return { rows: [], rowCount: 0 };
  }

  release(): void {
    this.released = true;
  }
}

class FakePool implements RelayPoolLike {
  readonly client = new FakePoolClient();
  readonly queries: string[] = [];
  ended = false;

  async query(text: string): Promise<{ rows: never[]; rowCount: number }> {
    this.queries.push(text);
    return { rows: [], rowCount: 0 };
  }

  async connect(): Promise<RelayPoolClientLike> {
    return this.client;
  }

  async end(): Promise<void> {
    this.ended = true;
  }
}

test("Relay 数据库执行健康检查、事务提交和连接池关闭", async () => {
  const pool = new FakePool();
  const database = createRelayDatabase({
    connectionString: "postgresql://relay:secret@127.0.0.1/relay",
    max: 10,
    ssl: false,
  }, () => pool);

  await database.verifyConnection();
  await database.transaction(async (transaction) => {
    await transaction.query("SELECT 42");
  });
  await database.close();

  assert.deepEqual(pool.queries, ["SELECT 1"]);
  assert.deepEqual(pool.client.queries, ["BEGIN", "SELECT 42", "COMMIT"]);
  assert.equal(pool.client.released, true);
  assert.equal(pool.ended, true);
});

test("Relay 数据库事务失败时回滚并释放连接", async () => {
  const pool = new FakePool();
  pool.client.failOn = "SELECT broken";
  const database = createRelayDatabase({
    connectionString: "postgresql://relay:secret@127.0.0.1/relay",
    max: 4,
    ssl: false,
  }, () => pool);

  await assert.rejects(
    database.transaction(async (transaction) => {
      await transaction.query("SELECT broken");
    }),
    /query_failed/,
  );

  assert.deepEqual(
    pool.client.queries,
    ["BEGIN", "SELECT broken", "ROLLBACK"],
  );
  assert.equal(pool.client.released, true);
});
