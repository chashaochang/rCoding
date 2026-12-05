
// Hvigor 默认不跟踪 cpp 目录外的 Rust 输入，配置时把源码指纹写入其原生依赖头。
const nativeSource = require('./native_source.cjs');
nativeSource.prepare(__dirname);
export { hapTasks } from '@ohos/hvigor-ohos-plugin';
