
import common from '@ohos.app.ability.common';
import { deviceInfo } from '@kit.BasicServicesKit';
import { FlutterPage } from '@ohos/flutter_ohos'
import { RcodexDesktopTitleBar } from '../desktop/RcodexDesktopTitleBar';

let storage = LocalStorage.getShared()
const EVENT_BACK_PRESS = 'EVENT_BACK_PRESS'

@Entry(storage)
@Component
struct Index {
  private context = getContext(this) as common.UIAbilityContext
  private readonly isDesktop: boolean = deviceInfo.deviceType === '2in1';
  @LocalStorageLink('viewId') viewId: string = "";

  build() {
    Column() {
      if (this.isDesktop) {
        RcodexDesktopTitleBar()
        FlutterPage({ viewId: this.viewId })
          .width('100%')
          .height('100%')
          .layoutWeight(1)
      } else {
        FlutterPage({ viewId: this.viewId })
      }
    }
  }

  onBackPress(): boolean {
    this.context.eventHub.emit(EVENT_BACK_PRESS)
    return true
  }
}
