import { FeishuAdapter, mapFeishuOperationError } from "./feishu-adapter.js";
import {
  parseHostMessage,
  sendPluginEvent,
  type HostMessage,
} from "./protocol.js";

const adapter = new FeishuAdapter({ emit: sendPluginEvent });
let initialized = false;
let operationChain = Promise.resolve();

function success(
  requestId: string,
  extra: Record<string, string | boolean | undefined> = {},
): void {
  sendPluginEvent({
    type: "response",
    requestId,
    success: true,
    ...Object.fromEntries(
      Object.entries(extra).filter((entry) => entry[1] !== undefined),
    ),
  });
}

function failure(requestId: string, error: unknown): void {
  const mapped = mapFeishuOperationError(error);
  sendPluginEvent({
    type: "response",
    requestId,
    success: false,
    errorCode: mapped.errorCode,
    retryable: mapped.retryable,
  });
}

async function handleMessage(message: HostMessage): Promise<void> {
  if (message.type === "initialize") {
    initialized = true;
    sendPluginEvent({
      type: "ready",
      requestId: message.requestId,
      pluginId: "feishu",
      apiVersion: 1,
    });
    return;
  }
  if (!initialized) {
    failure(message.requestId, new Error("feishu_not_initialized"));
    return;
  }
  try {
    switch (message.type) {
      case "connect-channel": {
        const identity = await adapter.connect(message.channel);
        success(message.requestId, identity);
        return;
      }
      case "disconnect-channel":
        await adapter.disconnect(message.channelId);
        success(message.requestId);
        return;
      case "send-notification": {
        const messageId = await adapter.sendNotification(
          message.channelId,
          message.chatId,
          message.title,
          message.summary,
        );
        success(message.requestId, { messageId });
        return;
      }
      case "send-message": {
        const messageId = await adapter.sendMessage(
          message.channelId,
          message.chatId,
          message.text,
        );
        success(message.requestId, { messageId });
        return;
      }
      case "send-approval-card": {
        const messageId = await adapter.sendApprovalCard(message.payload);
        success(message.requestId, { messageId });
        return;
      }
      case "update-approval-card":
        await adapter.updateApprovalCard(message.payload);
        success(message.requestId);
        return;
      case "ping":
        success(message.requestId);
        return;
      case "shutdown":
        await adapter.disconnectAll();
        success(message.requestId);
        process.disconnect?.();
        setImmediate(() => process.exit(0));
        return;
    }
  } catch (error) {
    failure(message.requestId, error);
  }
}

process.on("message", (rawMessage: unknown) => {
  operationChain = operationChain.then(async () => {
    let message: HostMessage;
    try {
      message = parseHostMessage(rawMessage);
    } catch {
      sendPluginEvent({ type: "error", errorCode: "feishu_ipc_message_invalid" });
      return;
    }
    await handleMessage(message);
  }).catch(() => undefined);
});

process.on("disconnect", () => {
  void adapter.disconnectAll().finally(() => process.exit(0));
});

