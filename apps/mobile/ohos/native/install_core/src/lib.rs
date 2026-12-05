//! 手机本地签名核心；网络账号凭据不进入此模块。
mod package;
mod signing;
mod transport;
#[cfg(test)]
#[path = "tests.rs"]
mod integration_tests;

use p256::pkcs8::{EncodePrivateKey, LineEnding};
use serde_json::{json, Value};
use std::ffi::{c_char, CStr, CString};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

static OPERATION: Mutex<()> = Mutex::new(());
const MAX_REQUEST: usize = 64 * 1024;

#[no_mangle]
pub extern "C" fn rcodex_install_source_hash() -> *const c_char {
    static VALUE: &[u8] = concat!("rcodex-native-source:", env!("RCODEX_NATIVE_SOURCE_SHA256"), "\0").as_bytes();
    VALUE.as_ptr().cast()
}

pub(crate) fn validate_bundle_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 128 || !name.contains('.') ||
        !name.split('.').all(|part| !part.is_empty() && part.bytes().all(|b|
            b.is_ascii_alphanumeric() || b == b'_')) {
        return Err("应用包名无效".into());
    }
    Ok(())
}

fn text<'a>(request: &'a Value, name: &str) -> Result<&'a str, String> {
    request.get(name).and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 4096)
        .ok_or_else(|| format!("缺少有效参数：{name}"))
}

/// 路径按组件检查，拒绝链接和 ..；不能仅用字符串前缀判断沙箱归属。
fn inside(root: &Path, relative: &str) -> Result<PathBuf, String> {
    if relative.is_empty() || relative.len() > 1024 { return Err("文件路径无效".into()); }
    let mut path = root.to_path_buf();
    for component in Path::new(relative).components() {
        let Component::Normal(part) = component else { return Err("文件路径越界".into()); };
        let part = part.to_str().ok_or("文件路径编码无效")?;
        if !part.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) {
            return Err("文件路径无效".into());
        }
        path.push(part);
        if let Ok(meta) = fs::symlink_metadata(&path) {
            if meta.file_type().is_symlink() { return Err("不允许符号链接".into()); }
        }
    }
    Ok(path)
}

fn small_file(path: &Path, limit: u64) -> Result<(), String> {
    let meta = fs::metadata(path).map_err(|_| "签名材料不存在")?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > limit {
        return Err("签名材料大小无效".into());
    }
    Ok(())
}

fn cpath(path: &Path) -> Result<CString, String> {
    CString::new(path.to_str().ok_or("路径编码无效")?).map_err(|_| "路径包含空字符".into())
}

fn execute(request: &Value) -> Result<Value, String> {
    let _guard = OPERATION.try_lock().map_err(|_| "另一个签名或安装任务正在进行")?;
    let root = Path::new(text(request, "root")?);
    if !root.is_absolute() || root.file_name().and_then(|v| v.to_str()) != Some("harmony-install") ||
        fs::canonicalize(root).map_err(|_| "安装目录不可用")? != root {
        return Err("安装目录无效".into());
    }
    fs::set_permissions(root, fs::Permissions::from_mode(0o700)).map_err(|_| "无法保护安装目录")?;
    let op = text(request, "operation")?;
    if op == "connect" || op == "udid" || op == "disconnect" {
        return transport::execute(root, request);
    }
    if op == "identity" {
        let key = inside(root, text(request, "key")?)?;
        if !key.exists() {
            let generated = p256::SecretKey::random(&mut rand::rngs::OsRng);
            let pem = generated.to_pkcs8_pem(LineEnding::LF).map_err(|_| "生成私钥失败")?;
            let mut output = OpenOptions::new().write(true).create_new(true).mode(0o600)
                .open(&key).map_err(|_| "无法保存本机私钥")?;
            output.write_all(pem.as_bytes()).map_err(|_| "无法保存本机私钥")?;
            output.sync_all().map_err(|_| "无法持久保存本机私钥")?;
        }
        small_file(&key, 8192)?;
        let pem = zeroize::Zeroizing::new(fs::read_to_string(key).map_err(|_| "无法读取本机私钥")?);
        return Ok(json!({"csr": signing::csr_from_private_key(&pem)?}));
    }
    if op == "certificate" {
        let key = inside(root, text(request, "key")?)?;
        let cert = inside(root, text(request, "certificate")?)?;
        small_file(&key, 8192)?; small_file(&cert, 2 * 1024 * 1024)?;
        return Ok(json!({"matches": signing::key_matches_certificate(cpath(&key)?.as_ptr(), cpath(&cert)?.as_ptr())?}));
    }
    if op == "profile" {
        let profile = inside(root, text(request, "profile")?)?;
        let cert = inside(root, text(request, "certificate")?)?;
        small_file(&profile, 2 * 1024 * 1024)?; small_file(&cert, 2 * 1024 * 1024)?;
        if !signing::profile_matches_certificate(cpath(&profile)?.as_ptr(), cpath(&cert)?.as_ptr())? {
            return Err("设备 Profile 与签名证书不匹配".into());
        }
        let bytes = signing::inspect_profile(cpath(&profile)?.as_ptr())?;
        return serde_json::from_slice(&bytes).map_err(|_| "设备 Profile 内容无效".into());
    }
    let input = inside(root, text(request, "input")?)?;
    let info = package::inspect(&input)?;
    match op {
        "inspect" => Ok(info),
        "verify" => { package::verify(&input)?; Ok(info) },
        "sign" => {
            let output = inside(root, text(request, "output")?)?;
            if input.extension() != output.extension() { return Err("输出安装包类型不一致".into()); }
            let key = inside(root, text(request, "key")?)?;
            let cert = inside(root, text(request, "certificate")?)?;
            let profile = inside(root, text(request, "profile")?)?;
            small_file(&key, 8192)?; small_file(&cert, 2 * 1024 * 1024)?;
            small_file(&profile, 2 * 1024 * 1024)?;
            let content = signing::inspect_profile(cpath(&profile)?.as_ptr())?;
            let row: Value = serde_json::from_slice(&content).map_err(|_| "Profile 内容无效")?;
            package::validate_profile(&row, &info, text(request, "udid")?)?;
            signing::sign(cpath(&input)?.as_ptr(), cpath(&output)?.as_ptr(),
                cpath(&key)?.as_ptr(), cpath(&cert)?.as_ptr(), cpath(&profile)?.as_ptr())?;
            package::verify(&output)?;
            Ok(info)
        }
        "install" => {
            package::verify(&input)?;
            transport::install(root, &input, &info, text(request, "udid")?)
        }
        _ => Err("不支持的安装操作".into()),
    }
}

/// NAPI 仅传递有界 JSON 和沙箱相对路径，不传安装包字节或账号令牌。
#[no_mangle]
pub unsafe extern "C" fn rcodex_install_execute(input: *const c_char) -> *mut c_char {
    let result = std::panic::catch_unwind(|| {
        if input.is_null() { return Err("请求为空".into()); }
        let raw = CStr::from_ptr(input).to_bytes();
        if raw.len() > MAX_REQUEST { return Err("请求过大".into()); }
        let request: Value = serde_json::from_slice(raw).map_err(|_| "请求格式无效")?;
        execute(&request)
    });
    let envelope = match result {
        Ok(Ok(data)) => json!({"ok": true, "data": data}),
        Ok(Err(error)) => json!({"ok": false, "error": error}),
        Err(_) => json!({"ok": false, "error": "原生安装组件执行失败"}),
    };
    CString::new(envelope.to_string()).unwrap().into_raw()
}

#[no_mangle]
pub unsafe extern "C" fn rcodex_install_free(value: *mut c_char) {
    if !value.is_null() { drop(CString::from_raw(value)); }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_paths_and_shell_names() {
        let root = tempfile::tempdir().unwrap();
        for path in ["../key", "/etc/passwd", "x/../../a", "a;id", "a\\b"] {
            assert!(inside(root.path(), path).is_err(), "{path}");
        }
        std::os::unix::fs::symlink("/tmp", root.path().join("link")).unwrap();
        assert!(inside(root.path(), "link/key").is_err());
        assert!(validate_bundle_name("com.example.app").is_ok());
        for name in ["com.x;id", "com..a", "app", "com.a$(id)"] {
            assert!(validate_bundle_name(name).is_err());
        }
    }
    #[test]
    fn private_key_is_reused_and_only_csr_returned() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("harmony-install"); fs::create_dir(&root).unwrap();
        let req = json!({"root": root, "operation":"identity", "key":"test.pem"});
        let first = execute(&req).unwrap();
        let before = fs::read(root.join("test.pem")).unwrap();
        assert!(first["csr"].as_str().unwrap().starts_with("-----BEGIN CERTIFICATE REQUEST-----"));
        assert!(first.get("privateKey").is_none());
        execute(&req).unwrap();
        assert_eq!(before, fs::read(root.join("test.pem")).unwrap());
        assert_eq!(fs::metadata(root.join("test.pem")).unwrap().permissions().mode() & 0o777, 0o600);
    }
}
