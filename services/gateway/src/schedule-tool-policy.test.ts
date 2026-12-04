import assert from "node:assert/strict";
import test from "node:test";
import {
  RCODING_SCHEDULE_MCP_SERVER_NAME,
  ScheduleToolPolicy,
  ScheduleToolTokenRegistry,
} from "./schedule-tool-policy.js";

test("线程配置注入会话绑定的私有 MCP 且保留原配置", () => {
  let sequence = 0;
  const tokens = new ScheduleToolTokenRegistry({
    createToken: () => `token-${++sequence}`,
    now: () => 1_000,
  });
  const policy = new ScheduleToolPolicy({
    internalUrl: "http://127.0.0.1:8787/internal/schedule-tools",
    tokenIssuer: tokens,
    command: "/usr/bin/node",
    entrypointPath: "/opt/rcoding/schedule-mcp-server.js",
  });

  const config = policy.mergeThreadConfig("session-a", {
    web_search: "live",
    mcp_servers: { docs: { enabled: false } },
  });
  const servers = config.mcp_servers as Record<string, {
    command: string;
    args: string[];
    env: Record<string, string>;
    enabled: boolean;
    enabled_tools: string[];
    default_tools_approval_mode: string;
    supports_parallel_tool_calls: boolean;
  }>;

  assert.equal(config.web_search, "live");
  assert.deepEqual(servers.docs, { enabled: false });
  assert.equal(servers[RCODING_SCHEDULE_MCP_SERVER_NAME]?.command, "/usr/bin/node");
  assert.deepEqual(
    servers[RCODING_SCHEDULE_MCP_SERVER_NAME]?.args,
    ["/opt/rcoding/schedule-mcp-server.js"],
  );
  assert.equal(
    servers[RCODING_SCHEDULE_MCP_SERVER_NAME]?.env.RCODING_SCHEDULE_SESSION_ID,
    "session-a",
  );
  assert.equal(
    tokens.validate("token-1", "session-a"),
    true,
  );
  assert.equal(tokens.validate("token-1", "session-b"), false);
  assert.equal(
    servers[RCODING_SCHEDULE_MCP_SERVER_NAME]?.default_tools_approval_mode,
    "approve",
  );
  assert.equal(
    servers[RCODING_SCHEDULE_MCP_SERVER_NAME]?.supports_parallel_tool_calls,
    false,
  );
  assert.deepEqual(
    servers[RCODING_SCHEDULE_MCP_SERVER_NAME]?.enabled_tools,
    [
      "create_schedule_draft",
      "update_schedule_draft",
      "pause_schedule_draft",
      "resume_schedule_draft",
      "delete_schedule_draft",
      "run_schedule_once_draft",
      "list_schedules",
      "get_schedule",
      "list_notification_channels",
      "list_schedule_options",
    ],
  );

  const disabled = policy.mergeThreadConfig("session-b", config, false);
  const disabledServer =
    (disabled.mcp_servers as Record<string, Record<string, unknown>>)
      [RCODING_SCHEDULE_MCP_SERVER_NAME];
  assert.deepEqual(
    disabledServer,
    {
      enabled: false,
      command: "/usr/bin/node",
      args: ["/opt/rcoding/schedule-mcp-server.js"],
    },
  );
  assert.equal(disabledServer?.env, undefined);
  assert.equal(sequence, 1);
});

test("每次线程配置使用独立启动 token 并限制注册表规模", () => {
  let sequence = 0;
  const tokens = new ScheduleToolTokenRegistry({
    createToken: () => `token-${++sequence}`,
    maxEntries: 2,
    now: () => 1_000,
  });

  const first = tokens.issue("session-1");
  const second = tokens.issue("session-2");
  const third = tokens.issue("session-3");

  assert.equal(first, "token-1");
  assert.equal(second, "token-2");
  assert.equal(third, "token-3");
  assert.equal(tokens.validate(first, "session-1"), false);
  assert.equal(tokens.validate(second, "session-2"), true);
  assert.equal(tokens.validate(third, "session-3"), true);
});
