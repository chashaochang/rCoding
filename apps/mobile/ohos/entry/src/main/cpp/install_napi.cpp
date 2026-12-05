#include <napi/native_api.h>
#include <memory>
#include <string>
#include <cstring>
#include "native_source_hash.h"

extern "C" char *rcodex_install_execute(const char *request);
extern "C" void rcodex_install_free(char *value);
extern "C" const char *rcodex_install_source_hash();

namespace {
struct Work {
    napi_async_work work = nullptr;
    napi_deferred deferred = nullptr;
    std::string input;
    std::string output;
};

void Execute(napi_env, void *data) {
    auto *work = static_cast<Work *>(data);
    // 大包签名与 HDC 都在工作线程执行，主线程只处理小型 JSON。
    char *result = rcodex_install_execute(work->input.c_str());
    if (result != nullptr) {
        work->output = result;
        rcodex_install_free(result);
    }
}

void Complete(napi_env env, napi_status status, void *data) {
    std::unique_ptr<Work> work(static_cast<Work *>(data));
    napi_value value;
    if (status != napi_ok || work->output.empty()) {
        napi_value message;
        napi_create_string_utf8(env, "原生安装任务未完成", NAPI_AUTO_LENGTH, &message);
        napi_create_error(env, nullptr, message, &value);
        napi_reject_deferred(env, work->deferred, value);
    } else {
        napi_create_string_utf8(env, work->output.c_str(), work->output.size(), &value);
        napi_resolve_deferred(env, work->deferred, value);
    }
    napi_delete_async_work(env, work->work);
}

napi_value Run(napi_env env, napi_callback_info info) {
    size_t count = 1, length = 0;
    napi_value arg;
    napi_get_cb_info(env, info, &count, &arg, nullptr, nullptr);
    if (count != 1 || napi_get_value_string_utf8(env, arg, nullptr, 0, &length) != napi_ok || length > 65536) {
        napi_throw_type_error(env, nullptr, "安装请求无效或过大");
        return nullptr;
    }
    auto work = std::make_unique<Work>();
    work->input.resize(length + 1);
    napi_get_value_string_utf8(env, arg, work->input.data(), length + 1, &length);
    work->input.resize(length);
    if (work->input.find('\0') != std::string::npos) {
        napi_throw_type_error(env, nullptr, "安装请求含空字符");
        return nullptr;
    }
    napi_value promise, name;
    napi_create_promise(env, &work->deferred, &promise);
    napi_create_string_utf8(env, "rcoding-install", NAPI_AUTO_LENGTH, &name);
    if (napi_create_async_work(env, nullptr, name, Execute, Complete, work.get(), &work->work) != napi_ok ||
        napi_queue_async_work(env, work->work) != napi_ok) {
        if (work->work != nullptr) napi_delete_async_work(env, work->work);
        napi_value error;
        napi_create_error(env, nullptr, name, &error);
        napi_reject_deferred(env, work->deferred, error);
        return promise;
    }
    work.release();
    return promise;
}

napi_value Init(napi_env env, napi_value exports) {
    if (std::strcmp(rcodex_install_source_hash(), "rcodex-native-source:" RCODEX_NATIVE_SOURCE_SHA256) != 0) {
        napi_throw_error(env, nullptr, "安装组件版本校验失败，请重新构建安装包");
        return nullptr;
    }
    napi_property_descriptor descriptor = {"execute", nullptr, Run, nullptr, nullptr, nullptr, napi_default, nullptr};
    napi_define_properties(env, exports, 1, &descriptor);
    return exports;
}
napi_module module = {1, 0, nullptr, Init, "rcodex_install", nullptr, {0}};
}
extern "C" __attribute__((constructor)) void RegisterRcodexInstall() { napi_module_register(&module); }
