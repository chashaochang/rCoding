# wakelock_plus OHOS source

- Repository: `https://gitcode.com/CPF-Flutter/fluttertpc_wakelock_plus.git`
- Branch: `br_v1.4.0_ohos`
- Commit: `25b83a36af3dab12fdd6d2a317793fb14cb7ce20`
- Upstream tag: `1.4.0-ohos.1.0.0-beta.1`

Only the OHOS native implementation is carried here. The complete upstream
package requires `package_info_plus ^9.0.0`, while this app intentionally stays
on `package_info_plus 8.3.1` for the current HarmonyOS Flutter toolchain.

`WakelockApi.ets` also aligns the codec IDs and response envelope with the
resolved `wakelock_plus_platform_interface 1.3.0` Pigeon 26 Dart code:

- `ToggleMessage`: 129
- `IsEnabledMessage`: 130
