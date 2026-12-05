import { BusinessError } from '@kit.BasicServicesKit';
import FormExtensionAbility from '@ohos.app.form.FormExtensionAbility';
import formBindingData from '@ohos.app.form.formBindingData';
import formInfo from '@ohos.app.form.formInfo';
import Want from '@ohos.app.ability.Want';
import { Log } from '@ohos/flutter_ohos';
import RcodexWidgetUpdater from './RcodexWidgetUpdater';

const TAG = 'RcodexWidgetFormAbility';

export default class RcodexWidgetFormAbility extends FormExtensionAbility {
  private readonly updater = RcodexWidgetUpdater.getInstance();

  onAddForm(want: Want): formBindingData.FormBindingData {
    const formId = this.readFormId(want);
    if (formId.length > 0) {
      this.updater.addForm(this.context, formId).catch((error: Object) => {
        this.logError('添加桌面卡片后刷新失败', error);
      });
    } else {
      this.updater.refreshAll(this.context).catch((error: Object) => {
        this.logError('添加桌面卡片时未读取到 formId', error);
      });
    }
    return this.updater.createBindingData(this.context);
  }

  onUpdateForm(formId: string): void {
    this.updater.refreshForm(this.context, formId).catch((error: Object) => {
      this.logError('系统触发桌面卡片刷新失败', error);
    });
  }

  onRequestForm(formId: string): void {
    this.updater.refreshForm(this.context, formId).catch((error: Object) => {
      this.logError('桌面请求卡片刷新失败', error);
    });
  }

  onCastToNormalForm(formId: string): void {
    this.updater.refreshForm(this.context, formId).catch((error: Object) => {
      this.logError('临时卡片转普通卡片后刷新失败', error);
    });
  }

  onRemoveForm(formId: string): void {
    this.updater.removeForm(this.context, formId).catch((error: Object) => {
      this.logError('删除桌面卡片记录失败', error);
    });
  }

  private readFormId(want: Want): string {
    const parameters = want.parameters;
    if (parameters == null) {
      return '';
    }
    const value = parameters[formInfo.FormParam.IDENTITY_KEY];
    if (typeof value === 'string') {
      return value.trim();
    }
    if (value == null) {
      return '';
    }
    return String(value).trim();
  }

  private logError(message: string, error: Object): void {
    const businessError = error as BusinessError;
    Log.e(
      TAG,
      `${message}，code=${businessError.code}, message=${businessError.message}`,
    );
  }
}
