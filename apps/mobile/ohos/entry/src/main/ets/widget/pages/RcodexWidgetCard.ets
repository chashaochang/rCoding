let storage = new LocalStorage();

@Entry(storage)
@Component
struct RcodexWidgetCard {
  @LocalStorageProp('gatewayName') gatewayName: string = 'rCoding';
  @LocalStorageProp('title') title: string = '连接 Gateway';
  @LocalStorageProp('status') status: string = '未连接';
  @LocalStorageProp('activity') activity: string = '打开 App 后选择可用 Gateway';
  @LocalStorageProp('runningCountText') runningCountText: string = '0';
  @LocalStorageProp('waitingApprovalCountText') waitingApprovalCountText: string = '0';
  @LocalStorageProp('pendingInputCountText') pendingInputCountText: string = '0';
  @LocalStorageProp('updatedAt') updatedAt: string = '';
  @LocalStorageProp('message') message: string = '等待同步';
  @LocalStorageProp('presentationState') presentationState: string = 'offline';

  build() {
    Stack() {
      Column() {
        Row({ space: 8 }) {
          Text(this.gatewayName)
            .fontSize(13)
            .fontWeight(FontWeight.Medium)
            .fontColor('#2D3138')
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)

          Text(this.status)
            .fontSize(11)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.statusTextColor())
            .maxLines(1)
            .padding({ left: 8, right: 8, top: 3, bottom: 3 })
            .backgroundColor(this.statusBackgroundColor())
            .borderRadius(8)
        }
        .width('100%')
        .alignItems(VerticalAlign.Center)

        Text(this.title)
          .fontSize(17)
          .fontWeight(FontWeight.Bold)
          .fontColor('#171A1F')
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
          .margin({ top: 8 })

        Text(this.activity)
          .fontSize(12)
          .fontColor('#5D6470')
          .lineHeight(17)
          .maxLines(1)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
          .margin({ top: 4 })
          .layoutWeight(1)

        Row({ space: 6 }) {
          this.CountChip(
            '运行',
            this.runningCountText,
            this.runningCountText !== '0',
          )
          this.CountChip(
            '授权',
            this.waitingApprovalCountText,
            this.waitingApprovalCountText !== '0',
          )
          this.CountChip(
            '输入',
            this.pendingInputCountText,
            this.pendingInputCountText !== '0',
          )
        }
        .width('100%')
        .margin({ top: 6 })

        Row({ space: 6 }) {
          Text(this.message)
            .fontSize(11)
            .fontColor('#747B86')
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)

          Text(this.updatedAt)
            .fontSize(11)
            .fontColor('#969DA8')
            .maxLines(1)
        }
        .width('100%')
        .alignItems(VerticalAlign.Center)
        .margin({ top: 6 })
      }
      .width('100%')
      .height('100%')
      .padding(12)
      .alignItems(HorizontalAlign.Start)
      .justifyContent(FlexAlign.SpaceBetween)
    }
    .width('100%')
    .height('100%')
    .backgroundColor(
      this.presentationState === 'offline' ? '#F4F6F8' : '#F8FAFF',
    )
    .borderRadius(8)
    .border({
      width: 1,
      color: this.presentationState === 'offline' ? '#1A8A8F98' : '#182D6CDF',
    })
    .onClick(() => {
      postCardAction(this, {
        action: 'router',
        abilityName: 'EntryAbility',
        params: {
          rcodexWidget: 'open',
        },
      });
    })
  }

  @Builder
  CountChip(label: string, value: string, active: boolean) {
    Row({ space: 3 }) {
      Text(label)
        .fontSize(10)
        .fontColor(active ? '#A84824' : '#777F8B')
        .maxLines(1)

      Text(value)
        .fontSize(12)
        .fontWeight(FontWeight.Bold)
        .fontColor(active ? '#8A3518' : '#313842')
        .maxLines(1)
    }
    .height(24)
    .padding({ left: 6, right: 6 })
    .backgroundColor(active ? '#FFF0E8' : '#FFFFFF')
    .border({ width: 1, color: active ? '#33C86F42' : '#1A77808C' })
    .borderRadius(6)
    .justifyContent(FlexAlign.Center)
    .alignItems(VerticalAlign.Center)
    .layoutWeight(1)
  }

  private statusTextColor(): string {
    if (this.presentationState === 'offline') {
      return '#6F7782';
    }
    if (this.presentationState === 'pending') {
      return '#9A3B18';
    }
    if (this.presentationState === 'running') {
      return '#164B8F';
    }
    return '#217346';
  }

  private statusBackgroundColor(): string {
    if (this.presentationState === 'offline') {
      return '#E7EAEE';
    }
    if (this.presentationState === 'pending') {
      return '#FFE7D8';
    }
    if (this.presentationState === 'running') {
      return '#DDEBFF';
    }
    return '#DCF4E7';
  }
}
