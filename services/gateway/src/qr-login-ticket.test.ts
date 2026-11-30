import assert from "node:assert/strict";
import test from "node:test";
import { QrLoginTicketStore } from "./qr-login-ticket.js";

test("QR Login Ticket 生成可一次性消费的短期票据", () => {
  const store = new QrLoginTicketStore();
  const ticket = store.createTicket(new Date("2026-07-09T00:00:00.000Z"));

  assert.match(ticket.token, /^[A-Za-z0-9_-]{40,}$/);
  assert.equal(ticket.expiresInSeconds, 120);
  assert.equal(
    store.consumeTicket(
      ticket.token,
      new Date("2026-07-09T00:01:00.000Z"),
    ),
    true,
  );
  assert.equal(
    store.consumeTicket(
      ticket.token,
      new Date("2026-07-09T00:01:01.000Z"),
    ),
    false,
  );
});

test("QR Login Ticket 过期后不可消费", () => {
  const store = new QrLoginTicketStore();
  const ticket = store.createTicket(new Date("2026-07-09T00:00:00.000Z"));

  assert.equal(
    store.consumeTicket(
      ticket.token,
      new Date("2026-07-09T00:02:01.000Z"),
    ),
    false,
  );
});

test("QR Login Ticket 一次性返回绑定的局域网地址", () => {
  const store = new QrLoginTicketStore();
  const ticket = store.createTicket(
    new Date("2026-07-09T00:00:00.000Z"),
    { lanBaseUrl: "http://192.168.1.10:8787" },
  );

  assert.deepEqual(
    store.consumeTicketWithConnection(
      ticket.token,
      new Date("2026-07-09T00:01:00.000Z"),
    ),
    { lanBaseUrl: "http://192.168.1.10:8787" },
  );
  assert.equal(
    store.consumeTicketWithConnection(
      ticket.token,
      new Date("2026-07-09T00:01:01.000Z"),
    ),
    undefined,
  );
});

test("QR Login Ticket 超过容量后清理最早过期的票据", () => {
  const store = new QrLoginTicketStore();
  const first = store.createTicket(new Date("2026-07-09T00:00:00.000Z"));

  for (let index = 0; index < 512; index += 1) {
    store.createTicket(new Date(`2026-07-09T00:00:01.${String(index).padStart(3, "0")}Z`));
  }

  assert.equal(store.size, 512);
  assert.equal(
    store.consumeTicket(first.token, new Date("2026-07-09T00:01:00.000Z")),
    false,
  );
});
