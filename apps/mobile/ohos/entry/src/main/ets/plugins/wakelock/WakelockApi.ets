import BasicMessageChannel, {
  Reply,
} from '@ohos/flutter_ohos/src/main/ets/plugin/common/BasicMessageChannel';
import {
  BinaryMessenger,
} from '@ohos/flutter_ohos/src/main/ets/plugin/common/BinaryMessenger';
import MessageCodec from '@ohos/flutter_ohos/src/main/ets/plugin/common/MessageCodec';
import StandardMessageCodec from '@ohos/flutter_ohos/src/main/ets/plugin/common/StandardMessageCodec';
import { ByteBuffer } from '@ohos/flutter_ohos/src/main/ets/util/ByteBuffer';

function asError(error: Object): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function wrapError(error: Object): Array<Object> {
  const normalized = asError(error);
  return [
    normalized.name.length > 0 ? normalized.name : 'wakelock_error',
    normalized.message,
    normalized.stack ?? '',
  ];
}

/** Pigeon 生成的常亮开关消息。 */
export class ToggleMessage {
  private readonly enable: boolean;

  constructor(enable: boolean) {
    this.enable = enable;
  }

  getEnable(): boolean {
    return this.enable;
  }

  toList(): Array<Object> {
    return [this.enable];
  }

  static fromList(message: Object): ToggleMessage {
    const values = message as Array<Object>;
    return new ToggleMessage(values[0] as boolean);
  }
}

/** Pigeon 生成的当前常亮状态消息。 */
export class IsEnabledMessage {
  private readonly enabled: boolean;

  constructor(enabled: boolean) {
    this.enabled = enabled;
  }

  getEnabled(): boolean {
    return this.enabled;
  }

  toList(): Array<Object> {
    return [this.enabled];
  }

  static fromList(message: Object): IsEnabledMessage {
    const values = message as Array<Object>;
    return new IsEnabledMessage(values[0] as boolean);
  }
}

/** 与 wakelock_plus_platform_interface 1.3.0 的 Pigeon 26 codec 对齐。 */
class WakelockApiCodec extends StandardMessageCodec {
  static readonly INSTANCE: WakelockApiCodec = new WakelockApiCodec();

  readValueOfType(type: number, buffer: ByteBuffer): ESObject {
    switch (type) {
      case 129:
        return ToggleMessage.fromList(super.readValue(buffer));
      case 130:
        return IsEnabledMessage.fromList(super.readValue(buffer));
      default:
        return super.readValueOfType(type, buffer);
    }
  }

  writeValue(stream: ByteBuffer, value: ESObject): ESObject {
    if (value instanceof ToggleMessage) {
      stream.writeInt8(129);
      super.writeValue(stream, value.toList());
    } else if (value instanceof IsEnabledMessage) {
      stream.writeInt8(130);
      super.writeValue(stream, value.toList());
    } else {
      super.writeValue(stream, value);
    }
  }
}

export abstract class WakelockApi {
  abstract toggle(message: ToggleMessage): Promise<void>;

  abstract isEnabled(): Promise<IsEnabledMessage>;

  private static getCodec(): MessageCodec<Object> {
    return WakelockApiCodec.INSTANCE;
  }

  static setup(binaryMessenger: BinaryMessenger, api: WakelockApi | null): void {
    const toggleChannel = new BasicMessageChannel<Object>(
      binaryMessenger,
      'dev.flutter.pigeon.wakelock_plus_platform_interface.WakelockPlusApi.toggle',
      WakelockApi.getCodec(),
    );
    if (api == null) {
      toggleChannel.setMessageHandler(null);
    } else {
      toggleChannel.setMessageHandler({
        async onMessage(message: Object, reply: Reply<Object>): Promise<void> {
          const argumentsList = message as Array<Object>;
          try {
            await api.toggle(argumentsList[0] as ToggleMessage);
            reply.reply(new Array<Object>());
          } catch (error) {
            reply.reply(wrapError(error as Object));
          }
        },
      });
    }

    const enabledChannel = new BasicMessageChannel<Object>(
      binaryMessenger,
      'dev.flutter.pigeon.wakelock_plus_platform_interface.WakelockPlusApi.isEnabled',
      WakelockApi.getCodec(),
    );
    if (api == null) {
      enabledChannel.setMessageHandler(null);
    } else {
      enabledChannel.setMessageHandler({
        async onMessage(_message: Object, reply: Reply<Object>): Promise<void> {
          try {
            const output = await api.isEnabled();
            reply.reply([output]);
          } catch (error) {
            reply.reply(wrapError(error as Object));
          }
        },
      });
    }
  }
}
