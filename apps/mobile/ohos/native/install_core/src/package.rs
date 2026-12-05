use crate::{signing, validate_bundle_name};
use serde_json::{json, Value};
use std::{collections::HashSet, fs, io::{Read, Seek, SeekFrom}, path::Path};
use zip::ZipArchive;

// 本地安装明确约束：安装包 1 GiB、单 HAP 展开 2 GiB、32 模块，不支持 ZIP64。
pub const MAX_PACKAGE: u64 = 1024 * 1024 * 1024;
const MAX_EXPANDED: u64 = 2 * MAX_PACKAGE;
const MAX_ENTRIES: usize = 100_000;

/// 在 ZIP 库分配目录对象前检查尾记录。本地安装不需要 ZIP64 或多卷压缩包。
pub(crate) fn preflight_zip(path: &Path) -> Result<(), String> {
    let mut file = fs::File::open(path).map_err(|_| "无法读取安装包")?;
    let size = file.metadata().map_err(|_| "无法读取安装包大小")?.len();
    if size == 0 || size > MAX_PACKAGE { return Err("安装包超过 1 GiB 或为空".into()); }
    let count = size.min(65557) as usize;
    file.seek(SeekFrom::End(-(count as i64))).map_err(|_| "安装包尾记录无效")?;
    let mut tail = vec![0u8; count]; file.read_exact(&mut tail).map_err(|_| "安装包尾记录损坏")?;
    let offset = (0..count.saturating_sub(21)).rev().find(|i| {
        tail[*i..].starts_with(b"PK\x05\x06") &&
            *i + 22 + u16::from_le_bytes([tail[*i+20],tail[*i+21]]) as usize == count
    }).ok_or("安装包缺少有效 ZIP 尾记录")?;
    let record = &tail[offset..];
    let entries = u16::from_le_bytes([record[10],record[11]]);
    let directory_size = u32::from_le_bytes(record[12..16].try_into().unwrap());
    let directory_start = u32::from_le_bytes(record[16..20].try_into().unwrap());
    if record[4..8] != [0u8;4] || entries == u16::MAX ||
        directory_size > 32 * 1024 * 1024 || record[8..10] != record[10..12] ||
        u64::from(directory_start) + u64::from(directory_size) > size - count as u64 + offset as u64 ||
        (offset >= 20 && tail[offset-20..].starts_with(b"PK\x06\x07")) {
        return Err("安装包目录过大，或使用不支持的 ZIP64/多卷格式".into());
    }
    Ok(())
}

fn hap_info(path: &Path) -> Result<Value, String> {
    preflight_zip(path)?;
    let mut archive = ZipArchive::new(fs::File::open(path).map_err(|_| "无法读取 HAP")?)
        .map_err(|_| "安装包不是有效 ZIP")?;
    if archive.len() > MAX_ENTRIES { return Err("安装包文件数量过多".into()); }
    let mut total = 0u64;
    let mut names = HashSet::new();
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|_| "安装包目录损坏")?;
        let name = entry.name();
        if !names.insert(name.to_string()) || entry.enclosed_name().is_none() || name.contains('\\') ||
            entry.unix_mode().is_some_and(|m| m & 0o170000 == 0o120000) {
            return Err("安装包包含重复或不安全路径".into());
        }
        total = total.checked_add(entry.size()).ok_or("安装包尺寸溢出")?;
        if total > MAX_EXPANDED { return Err("安装包展开大小超过 2 GiB".into()); }
        if (name.ends_with(".abc") || name.ends_with(".so")) && entry.size() > 256 * 1024 * 1024 {
            return Err("单个代码文件超过 256 MiB，无法在本机安全签名".into());
        }
    }
    let module: Value = serde_json::from_slice(&signing::zip_entry(&mut archive, "module.json", 256 * 1024)?)
        .map_err(|_| "module.json 无效")?;
    let bundle = module.pointer("/app/bundleName").and_then(Value::as_str).ok_or("缺少应用包名")?;
    validate_bundle_name(bundle)?;
    let mut version = module.pointer("/app/versionCode").and_then(Value::as_u64).unwrap_or(0);
    if archive.file_names().any(|name| name == "pack.info") {
        let pack: Value = serde_json::from_slice(&signing::zip_entry(&mut archive, "pack.info", 256 * 1024)?)
            .map_err(|_| "pack.info 无效")?;
        if pack.pointer("/summary/app/bundleName").and_then(Value::as_str) != Some(bundle) {
            return Err("安装包内的应用标识不一致".into());
        }
        version = pack.pointer("/summary/app/version/code").and_then(Value::as_u64).unwrap_or(0);
    }
    let name = module.pointer("/module/name").and_then(Value::as_str).ok_or("缺少模块名")?;
    if name.is_empty() || name.len() > 128 || version == 0 || version > u32::MAX as u64 {
        return Err("应用版本或模块名无效".into());
    }
    let permissions: Vec<Value> = module.pointer("/module/requestPermissions").and_then(Value::as_array)
        .into_iter().flatten().filter_map(|row| row.get("name")).cloned().collect();
    if permissions.len() > 256 { return Err("权限数量超过支持范围".into()); }
    Ok(json!({"bundleName":bundle,"versionCode":version,"moduleName":name,"permissions":permissions}))
}

pub fn inspect(path: &Path) -> Result<Value, String> {
    let meta = fs::metadata(path).map_err(|_| "安装包不存在")?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_PACKAGE {
        return Err("仅支持不超过 1 GiB 的安装包".into());
    }
    match path.extension().and_then(|v| v.to_str()) {
        Some("hap") => hap_info(path),
        Some("app") => {
            let staged = signing::stage_app_modules(path, path)?;
            let mut result = Value::Null;
            let mut permissions = Vec::new();
            for (_, module) in &staged {
                let row = hap_info(&module.0)?;
                if !result.is_null() && (result["bundleName"] != row["bundleName"] ||
                    result["versionCode"] != row["versionCode"]) { return Err("APP 模块身份不一致".into()); }
                permissions.extend(row["permissions"].as_array().unwrap().iter().cloned());
                result = row;
            }
            permissions.sort_by_key(Value::to_string); permissions.dedup();
            result["permissions"] = json!(permissions); result["moduleCount"] = json!(staged.len());
            Ok(result)
        }
        _ => Err("仅支持 HAP 或 APP 安装包".into()),
    }
}

pub fn validate_profile(profile: &Value, info: &Value, udid: &str) -> Result<(), String> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "设备时间无效")?.as_secs();
    let devices = profile.pointer("/debug-info/device-ids").and_then(Value::as_array).ok_or("Profile 未包含设备授权")?;
    if profile["type"] != "debug" || profile.pointer("/bundle-info/bundle-name") != Some(&info["bundleName"]) ||
        profile.pointer("/validity/not-before").and_then(Value::as_u64).unwrap_or(u64::MAX) > now ||
        profile.pointer("/validity/not-after").and_then(Value::as_u64).unwrap_or(0) <= now + 60 ||
        !devices.iter().any(|v| v.as_str() == Some(udid)) {
        return Err("Profile 的应用、设备或有效期不匹配".into());
    }
    Ok(())
}

pub fn verify(path: &Path) -> Result<(), String> {
    if path.extension().and_then(|v| v.to_str()) == Some("app") {
        for (_, module) in signing::stage_app_modules(path, path)? { signing::verify_installable_hap(&module.0)?; }
        Ok(())
    } else { signing::verify_installable_hap(path) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn expired_or_other_device_profile_is_rejected() {
        let info=json!({"bundleName":"com.example.app"});
        let profile=json!({"type":"debug","bundle-info":{"bundle-name":"com.example.app"},
            "debug-info":{"device-ids":["device-a"]},"validity":{"not-before":1,"not-after":u64::MAX}});
        assert!(validate_profile(&profile,&info,"device-a").is_ok());
        assert!(validate_profile(&profile,&info,"device-b").is_err());
        let mut expired=profile.clone();expired["validity"]["not-after"]=json!(1);
        assert!(validate_profile(&expired,&info,"device-a").is_err());
        assert!(validate_profile(&profile,&json!({"bundleName":"com.other.app"}),"device-a").is_err());
    }
}
