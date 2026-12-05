import { RcodexDesktopPet } from '../desktop/RcodexDesktopPet';

@Entry
@Component
struct DesktopPet {
  build() {
    Stack({ alignContent: Alignment.Center }) {
      RcodexDesktopPet()
    }
    .width('100%')
    .height('100%')
    .backgroundColor(Color.Transparent)
  }
}
