use crate::{package, signing, text, validate_bundle_name};
use qingqi_hdc_transport as hdc;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::Read, path::Path, time::Duration};

#[derive(Clone, Copy)]
enum Step {
    Connect,
    DeviceId,
    Install,
    Verify,
    PrepareFiles,
    TransferFile,
    VerifyFile,
    Cleanup,
}

impl Step {
    fn failure(self) -> &'static str {
        match self {
            Self::Connect => "未能连接本机无线调试，请检查当前端口和系统调试授权",
            Self::DeviceId => "无线调试未能读取本机设备标识，请重新连接",
            Self::Install => "安装未获确认，请在系统中核对安装结果及安装包签名",
            Self::Verify => "安装命令已完成，但未能核对已安装版本，请先在系统中确认",
            Self::PrepareFiles => "未能准备设备安装目录，请检查无线调试连接",
            Self::TransferFile => "未能传输安装模块，请检查调试连接和可用空间",
            Self::VerifyFile => "未能核对传输后的安装模块，请重试",
            Self::Cleanup => "未能清理本次安装的临时文件",
        }
    }
}

fn checked_output(step: Step, output: String) -> Result<String, String> {
    // 设备回包可能附带设备标识或路径，只返回固定的阶段提示。
    if output.len() > 1024 * 1024 || output.contains("[Fail]") {
        return Err(step.failure().into());
    }
    Ok(output)
}

fn command(step: Step, port: u16, args: &[String], seconds: u64) -> Result<String, String> {
    let output = hdc::command(port, args, Duration::from_secs(seconds))
        .map_err(|_| step.failure())?;
    checked_output(step, output)
}

fn udid(port: u16) -> Result<String, String> {
    let output=command(Step::DeviceId,port,&["shell".into(),"bm".into(),"get".into(),"--udid".into()],20)?;
    parse_udid(&output)
}

fn parse_udid(output: &str) -> Result<String, String> {
    output.split_whitespace().find(|s| (40..=128).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .map(str::to_owned).ok_or_else(|| Step::DeviceId.failure().into())
}

pub fn execute(root:&Path,request:&Value)->Result<Value,String>{
    if request["operation"]=="disconnect" {
        hdc::disconnect().map_err(|_| "释放调试连接失败")?;
        return Ok(json!({}));
    }
    let port=hdc::start(root,38710).map_err(|_| "无法启动本机调试连接")?;
    if request["operation"]=="connect" {
        let target=request["port"].as_u64().filter(|v|(1024..=65535).contains(v)).ok_or("无线调试端口必须在 1024～65535 之间")?;
        hdc::disconnect().map_err(|_| "无法释放原调试连接")?;
        command(Step::Connect,port,&["tconn".into(),format!("127.0.0.1:{target}")],30)?;
    }
    Ok(json!({"udid":udid(port)?}))
}

struct DeviceLease;
impl Drop for DeviceLease { fn drop(&mut self){let _=hdc::disconnect();} }

/// 只安装指定包；从不自动卸载。签名冲突必须由用户自己决定如何处理数据。
pub fn install(root:&Path,input:&Path,info:&Value,expected_udid:&str)->Result<Value,String>{
    let port=hdc::start(root,38710).map_err(|_| "无法建立调试连接")?;
    let _lease=DeviceLease;
    if udid(port)?!=expected_udid{return Err("设备身份发生变化，请重新连接".into());}
    let bundle=text(info,"bundleName")?;validate_bundle_name(bundle)?;
    let output=if input.extension().and_then(|s|s.to_str())==Some("app") {
        install_app(port,input,info,expected_udid)?
    }else{
        validate_hap_profile(input,info,expected_udid)?;
        command(Step::Install,port,&["install".into(),"-r".into(),input.to_string_lossy().into()],300)?
    };
    if !output.to_ascii_lowercase().contains("success") || output.to_ascii_lowercase().contains("failed") {
        return Err("安装未成功；可能存在签名冲突、授权过期或空间不足，请检查设备提示".into());
    }
    let installed=command(Step::Verify,port,&["shell".into(),"bm".into(),"dump".into(),"-n".into(),bundle.into()],20)?;
    let start=installed.find('{').ok_or("安装已执行，但无法核对安装结果")?;
    let installed:Value=serde_json::from_str(&installed[start..]).map_err(|_| "安装已执行，但设备版本信息无效")?;
    let code=installed.get("versionCode").or_else(||installed.pointer("/applicationInfo/versionCode"));
    let name=installed.get("name").or_else(||installed.pointer("/applicationInfo/bundleName"));
    if code!=Some(&info["versionCode"]) || name.and_then(Value::as_str)!=Some(bundle) {
        return Err("安装已执行，但应用身份与版本尚未核对成功".into());
    }
    Ok(info.clone())
}

fn validate_hap_profile(path:&Path,info:&Value,udid:&str)->Result<(),String>{
    let verified=signing::verified_hap(path)?;
    let bytes=verified.profile.ok_or("安装包缺少设备 Profile")?;
    let verified=hapsigner::ProfileVerifier::verify(&bytes).map_err(|_| "Profile 验签失败")?;
    let profile:Value=serde_json::from_slice(&verified.content).map_err(|_| "Profile 内容无效")?;
    if profile["type"]=="debug" {package::validate_profile(&profile,info,udid)?;}
    Ok(())
}

fn install_app(port:u16,input:&Path,info:&Value,udid:&str)->Result<String,String>{
    let modules=signing::stage_app_modules(input,input)?;
    let folder=format!("/data/local/tmp/rcoding-install-{:016x}",rand::random::<u64>());
    command(Step::PrepareFiles,port,&["shell".into(),"mkdir".into(),folder.clone()],15)?;
    let result=(||{
        let mut paths=Vec::new();
        for(i,(_,module))in modules.iter().enumerate(){
            validate_hap_profile(&module.0,info,udid)?;
            let dest=format!("{folder}/module-{i}.hap");
            let sent=command(Step::TransferFile,port,&["file".into(),"send".into(),module.0.to_string_lossy().into(),dest.clone()],300)?;
            if !sent.contains("FileTransfer finish"){return Err("模块传输未完成".into());}
            let mut hash=Sha256::new();let mut file=fs::File::open(&module.0).map_err(|_|"无法校验模块")?;
            let mut buffer=[0u8;64*1024];loop{let count=file.read(&mut buffer).map_err(|_|"无法读取模块")?;if count==0{break;}hash.update(&buffer[..count]);}
            let expected=format!("{:x}",hash.finalize());
            let actual=command(Step::VerifyFile,port,&["shell".into(),"sha256sum".into(),dest.clone()],45)?;
            if actual.split_whitespace().next()!=Some(&expected){return Err("模块传输校验失败".into());}
            paths.push(dest);
        }
        let mut args=vec!["shell".into(),"bm".into(),"install".into(),"-p".into()];args.extend(paths);
        command(Step::Install,port,&args,300)
    })();
    // 仅清理本次随机生成的调试暂存目录，不操作设备上已安装应用的数据。
    let _=command(Step::Cleanup,port,&["shell".into(),"rm".into(),"-rf".into(),folder],15);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_pc_udid_on_its_own_line() {
        let id = "ABCDEF0123456789".repeat(4);
        let output = format!("udid of current device is :\r\n{id}\r\n");
        assert_eq!(parse_udid(&output).unwrap(), id);
        assert!(parse_udid("udid of current device is :\r\n").is_err());
    }

    #[test]
    fn failures_show_the_stage_without_including_device_output() {
        for step in [Step::Connect, Step::DeviceId, Step::Install, Step::Verify] {
            assert_eq!(
                checked_output(step, "[Fail]/private/path".into()).unwrap_err(),
                step.failure()
            );
        }
        assert_ne!(Step::DeviceId.failure(), Step::Install.failure());
        assert_ne!(Step::Install.failure(), Step::Verify.failure());
        assert!(checked_output(Step::DeviceId, "x".repeat(1024 * 1024 + 1)).is_err());
        assert_eq!(checked_output(Step::PrepareFiles, String::new()).unwrap(), "");
    }
}
