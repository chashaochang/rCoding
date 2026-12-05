// 改编自 QSStore，MIT，见 ../THIRD_PARTY_NOTICES.md。
// 已移除上游商店专用嵌套安装包和全部 HDC/自动卸载接口。
//! In-process HAP signing bridge. No key, profile or certificate is embedded
//! in the application; callers supply paths inside their own sandbox.

use std::ffi::{c_char, CStr};
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::{fs, panic};
use std::str::FromStr;
use crate::validate_bundle_name;

use hapsigner::{
    ApplicationVerification, ApplicationVerifier, HapSigner, InputFormat, ProfileVerifier, SignOptions, SigningAlgorithm,
    SigningKey, SigningMaterial,
};
use memmap2::MmapOptions;
use p256::pkcs8::{DecodePrivateKey, DecodePublicKey, EncodePrivateKey};
use p256::ecdsa::DerSignature;
use sha2::{Digest, Sha256};
use x509_cert::builder::{Builder, RequestBuilder};
use x509_cert::der::{pem::LineEnding, Decode, Encode, EncodePem};
use x509_cert::{name::Name, Certificate};
use zeroize::Zeroizing;
use zip::{ZipArchive, ZipWriter};

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

pub(super) struct PendingOutput(pub(super) std::path::PathBuf);

impl PendingOutput {
    fn beside(destination: &Path) -> Result<Self, String> {
        let parent = destination
            .parent()
            .ok_or("output has no parent directory")?;
        let name = destination.file_name().ok_or("output has no file name")?;
        for _ in 0..16 {
            let nonce = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
            let path = parent.join(format!(
                ".{}.rcoding-{}-{nonce}.hap",
                name.to_string_lossy(),
                std::process::id()
            ));
            match fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&path)
            {
                Ok(_) => return Ok(Self(path)),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(_) => return Err("cannot create temporary signed HAP".into()),
            }
        }
        Err("cannot allocate temporary signed HAP".into())
    }
}

impl Drop for PendingOutput {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

fn path(value: *const c_char) -> Result<String, String> {
    if value.is_null() {
        return Err("missing signing path".into());
    }
    let text = unsafe { CStr::from_ptr(value) }
        .to_str()
        .map_err(|_| "signing path is not UTF-8")?;
    if text.is_empty() || text.len() > 4096 {
        return Err("invalid signing path".into());
    }
    Ok(text.to_owned())
}

fn first_pem_block<'a>(text: &'a str, kind: &str) -> Result<&'a str, String> {
    let begin = format!("-----BEGIN {kind}-----");
    let end = format!("-----END {kind}-----");
    let start = text
        .find(&begin)
        .ok_or_else(|| format!("{kind} PEM block is missing"))?;
    let finish = text[start..]
        .find(&end)
        .ok_or_else(|| format!("{kind} PEM block is incomplete"))?
        + start
        + end.len();
    Ok(&text[start..finish])
}

#[derive(PartialEq, Eq)]
enum EcPublicKey {
    P256(p256::PublicKey),
    P384(p384::PublicKey),
}

enum EcPrivateKey {
    P256(p256::SecretKey),
    P384(p384::SecretKey),
}

impl EcPrivateKey {
    fn public_key(&self) -> EcPublicKey {
        match self {
            Self::P256(key) => EcPublicKey::P256(key.public_key()),
            Self::P384(key) => EcPublicKey::P384(key.public_key()),
        }
    }

    fn signing_algorithm(&self) -> SigningAlgorithm {
        match self {
            Self::P256(_) => SigningAlgorithm::EcdsaSha256,
            Self::P384(_) => SigningAlgorithm::EcdsaSha384,
        }
    }

    fn to_pkcs8_der(&self) -> Result<Vec<u8>, String> {
        match self {
            Self::P256(key) => key.to_pkcs8_der().map(|der| der.as_bytes().to_vec()),
            Self::P384(key) => key.to_pkcs8_der().map(|der| der.as_bytes().to_vec()),
        }
        .map_err(|_| "cannot encode EC private key".into())
    }
}

fn parse_ec_private_key(pem: &str) -> Result<EcPrivateKey, String> {
    let block = first_pem_block(pem, "PRIVATE KEY")?;
    if let Ok(key) = p256::SecretKey::from_pkcs8_pem(block) {
        return Ok(EcPrivateKey::P256(key));
    }
    p384::SecretKey::from_pkcs8_pem(block)
        .map(EcPrivateKey::P384)
        .map_err(|_| "invalid P-256/P-384 private key".into())
}

/// A valid certificate may use another curve or RSA. Such a certificate
/// cannot match our EC key, but must not abort scanning the account's list.
fn certificate_public_key(der: &[u8]) -> Result<Option<EcPublicKey>, String> {
    let cert = Certificate::from_der(der).map_err(|_| "invalid certificate DER")?;
    let spki = cert
        .tbs_certificate
        .subject_public_key_info
        .to_der()
        .map_err(|_| "invalid certificate public key")?;
    if let Ok(key) = p256::PublicKey::from_public_key_der(&spki) {
        return Ok(Some(EcPublicKey::P256(key)));
    }
    if let Ok(key) = p384::PublicKey::from_public_key_der(&spki) {
        return Ok(Some(EcPublicKey::P384(key)));
    }
    Ok(None)
}

pub(super) fn key_matches_certificate(
    private_key: *const c_char,
    certificate: *const c_char,
) -> Result<bool, String> {
    let key_path = path(private_key)?;
    let cert_path = path(certificate)?;
    let key_pem =
        Zeroizing::new(fs::read_to_string(&key_path).map_err(|error| format!("cannot read private key {key_path}: {error}"))?);
    let key = parse_ec_private_key(&key_pem)?;
    let certificate_bytes = fs::read(&cert_path).map_err(|error| format!("cannot read certificate {cert_path}: {error}"))?;
    let chain =
        SigningKey::cert_chain_from_bytes(&certificate_bytes).map_err(|_| "invalid certificate")?;
    if chain.len() < 2 {
        return Ok(false);
    }
    let leaf = chain.first().ok_or("certificate is empty")?;
    let public_key = certificate_public_key(leaf)?;
    Ok(Some(key.public_key()) == public_key)
}

#[no_mangle]
pub extern "C" fn rcodex_certificate_fingerprint(
    certificate: *const c_char,
    output: *mut u8,
    output_capacity: usize,
    error_buffer: *mut c_char,
    error_capacity: usize,
) -> i32 {
    let result = panic::catch_unwind(|| -> Result<String, String> {
        let cert_path = path(certificate)?;
        let bytes = fs::read(cert_path).map_err(|error| format!("cannot read certificate: {error}"))?;
        let chain = SigningKey::cert_chain_from_bytes(&bytes)
            .map_err(|_| "invalid certificate".to_string())?;
        let leaf = chain.first().ok_or("certificate is empty")?;
        Ok(format!("{:x}", Sha256::digest(leaf)).to_uppercase())
    });
    match result {
        Ok(Ok(fingerprint)) if !output.is_null() && output_capacity >= 65 => {
            unsafe {
                std::ptr::copy_nonoverlapping(fingerprint.as_ptr(), output, 64);
                *output.add(64) = 0;
            }
            write_error(error_buffer, error_capacity, "");
            0
        }
        Ok(Ok(_)) => { write_error(error_buffer, error_capacity, "fingerprint buffer too small"); 1 }
        Ok(Err(error)) => { write_error(error_buffer, error_capacity, &error); 1 }
        Err(_) => { write_error(error_buffer, error_capacity, "certificate fingerprint failed"); 2 }
    }
}

/// 1 means the key matches the certificate leaf; 0 means it does not;
/// -1 means the material could not be parsed. No key bytes leave the module.
#[no_mangle]
pub extern "C" fn rcodex_key_matches_certificate(
    private_key: *const c_char,
    certificate: *const c_char,
    error_buffer: *mut c_char,
    error_capacity: usize,
) -> i32 {
    write_error(error_buffer, error_capacity, "");
    match panic::catch_unwind(|| key_matches_certificate(private_key, certificate)) {
        Ok(Ok(true)) => 1,
        Ok(Ok(false)) => 0,
        Ok(Err(error)) => {
            write_error(error_buffer, error_capacity, &error);
            -1
        }
        Err(_) => {
            write_error(error_buffer, error_capacity, "key verification stopped unexpectedly");
            -1
        }
    }
}

/// Build the PKCS#10 request from the same PKCS#8 key used for HAP signing.
/// The platform CSR API fails for freshly generated EC keys on HarmonyOS 6.1;
/// doing this in the existing Rust signer avoids a second key or AGC slot.
pub(super) fn csr_from_private_key(private_key_pem: &str) -> Result<String, String> {
    let private_key = parse_ec_private_key(private_key_pem)?;
    // RFC4514 order is reverse of the slash-separated subject used by ArkTS.
    let subject = Name::from_str("CN=rcoding-installer,OU=Device,O=rCoding,C=CN")
        .map_err(|_| "invalid CSR subject")?;
    let request = match private_key {
        EcPrivateKey::P256(key) => {
            let signer = p256::ecdsa::SigningKey::from(key);
            RequestBuilder::new(subject, &signer)
                .map_err(|_| "cannot prepare certificate request")?
                .build::<DerSignature>()
                .map_err(|_| "cannot sign certificate request")?
        }
        EcPrivateKey::P384(key) => {
            let signer = p384::ecdsa::SigningKey::from(key);
            RequestBuilder::new(subject, &signer)
                .map_err(|_| "cannot prepare certificate request")?
                .build::<p384::ecdsa::DerSignature>()
                .map_err(|_| "cannot sign certificate request")?
        }
    };
    request.to_pem(LineEnding::LF).map_err(|_| "cannot encode certificate request".into())
}

/// Returns a NUL-terminated-error status and a bounded PEM CSR. The private
/// key is supplied by the app process and never sent to a server here.
#[no_mangle]
pub extern "C" fn rcodex_generate_csr(
    private_key_pem: *const c_char,
    output: *mut u8,
    output_capacity: usize,
    output_length: *mut usize,
    error_buffer: *mut c_char,
    error_capacity: usize,
) -> i32 {
    let result = panic::catch_unwind(|| -> Result<String, String> {
        if private_key_pem.is_null() {
            return Err("missing private key".into());
        }
        let input = unsafe { CStr::from_ptr(private_key_pem) }
            .to_str().map_err(|_| "private key is not UTF-8")?;
        if input.len() > 4096 { return Err("private key is too long".into()); }
        csr_from_private_key(input)
    });
    let csr = match result {
        Ok(Ok(csr)) => csr,
        Ok(Err(error)) => { write_error(error_buffer, error_capacity, &error); return 1; }
        Err(_) => {
            write_error(error_buffer, error_capacity, "CSR generation stopped unexpectedly");
            return 2;
        }
    };
    if output.is_null() || output_length.is_null() || csr.len() > output_capacity {
        write_error(error_buffer, error_capacity, "CSR output exceeds buffer");
        return 1;
    }
    unsafe {
        std::ptr::copy_nonoverlapping(csr.as_ptr(), output, csr.len());
        *output_length = csr.len();
    }
    write_error(error_buffer, error_capacity, "");
    0
}

pub(super) fn inspect_profile(path_ptr: *const c_char) -> Result<Vec<u8>, String> {
    let path = path(path_ptr)?;
    let bytes = fs::read(path).map_err(|_| "cannot read signed profile")?;
    if bytes.is_empty() || bytes.len() > 2 * 1024 * 1024 {
        return Err("signed profile size is invalid".into());
    }
    let verified = ProfileVerifier::verify(&bytes)
        .map_err(|error| format!("signed profile verification: {error}"))?;
    std::str::from_utf8(&verified.content).map_err(|_| "signed profile content is not UTF-8")?;
    Ok(verified.content)
}

/// Returns the cryptographically verified profile JSON. Callers must still
/// validate bundle, UDID, ACL and validity fields for their install job.
#[no_mangle]
pub extern "C" fn rcodex_read_signed_profile(
    profile_path: *const c_char,
    output: *mut u8,
    output_capacity: usize,
    output_length: *mut usize,
    error_buffer: *mut c_char,
    error_capacity: usize,
) -> i32 {
    match panic::catch_unwind(|| inspect_profile(profile_path)) {
        Ok(Ok(content))
            if !output.is_null()
                && !output_length.is_null()
                && content.len() <= output_capacity =>
        {
            unsafe {
                std::ptr::copy_nonoverlapping(content.as_ptr(), output, content.len());
                *output_length = content.len();
            }
            write_error(error_buffer, error_capacity, "");
            0
        }
        Ok(Ok(_)) => {
            write_error(
                error_buffer,
                error_capacity,
                "verified profile is too large",
            );
            1
        }
        Ok(Err(error)) => {
            write_error(error_buffer, error_capacity, &error);
            1
        }
        Err(_) => {
            write_error(
                error_buffer,
                error_capacity,
                "profile verifier stopped unexpectedly",
            );
            2
        }
    }
}

pub(super) fn profile_matches_certificate(
    profile_path: *const c_char,
    certificate_path: *const c_char,
) -> Result<bool, String> {
    let content = inspect_profile(profile_path)?;
    let local_path = path(certificate_path)?;
    let local = fs::read(local_path).map_err(|_| "cannot read local certificate")?;
    let local_chain =
        SigningKey::cert_chain_from_bytes(&local).map_err(|_| "local certificate is invalid")?;
    Ok(chain_for_profile(&content, local_chain).is_ok())
}

fn debug_profile_certificate(content: &[u8]) -> Result<Vec<u8>, String> {
    let json: serde_json::Value = serde_json::from_slice(content)
        .map_err(|_| "verified profile is not JSON")?;
    if json.get("type").and_then(|value| value.as_str()) != Some("debug") {
        return Err("signing requires a debug device profile".into());
    }
    let pem = json.pointer("/bundle-info/development-certificate")
        .and_then(|value| value.as_str()).ok_or("profile certificate is missing")?;
    SigningKey::cert_chain_from_bytes(pem.as_bytes())
        .map_err(|_| "profile certificate is invalid".to_string())?
        .into_iter().next().ok_or("profile certificate is empty".into())
}

// A renewed AGC certificate can contain the same public key with different DER.
// The device requires the exact leaf declared in its signed Profile, not just
// the same key. Reuse that leaf and the downloaded issuer chain without changing
// the user's private key or occupying another AGC certificate slot.
fn chain_for_profile(content: &[u8], mut local_chain: Vec<Vec<u8>>)
    -> Result<Vec<Vec<u8>>, String> {
    if local_chain.len() < 2 { return Err("certificate chain is incomplete".into()); }
    let profile_leaf = debug_profile_certificate(content)?;
    let local_leaf = &local_chain[0];
    let key = certificate_public_key(&profile_leaf)?;
    if key.is_none() || key != certificate_public_key(local_leaf)? {
        return Err("signing certificate differs from AGC profile; refresh device authorization".into());
    }
    let profile_certificate = Certificate::from_der(&profile_leaf)
        .map_err(|_| "invalid profile certificate")?;
    let local_certificate = Certificate::from_der(local_leaf)
        .map_err(|_| "invalid local certificate")?;
    if profile_certificate.tbs_certificate.issuer != local_certificate.tbs_certificate.issuer {
        return Err("profile certificate issuer changed; refresh device authorization".into());
    }
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "device clock is invalid")?;
    let validity = &profile_certificate.tbs_certificate.validity;
    if now < validity.not_before.to_unix_duration() || now >= validity.not_after.to_unix_duration() {
        return Err("profile signing certificate is expired or not yet valid".into());
    }
    local_chain[0] = profile_leaf;
    SigningKey::cert_chain_from_bytes(&local_chain.concat())
        .map_err(|error| format!("profile certificate chain: {error}"))
}

fn verify_profile_signer(hap: &ApplicationVerification) -> Result<(), String> {
    let Some(profile) = hap.profile.as_ref() else { return Ok(()); };
    let content = ProfileVerifier::verify(profile)
        .map_err(|error| format!("device profile verification: {error}"))?.content;
    let json: serde_json::Value = serde_json::from_slice(&content)
        .map_err(|_| "verified profile is not JSON")?;
    if json.get("type").and_then(|value| value.as_str()) == Some("debug") {
        let leaf = debug_profile_certificate(&content)?;
        let chain = SigningKey::cert_chain_from_bytes(&hap.certificates.concat())
            .map_err(|error| format!("HAP certificate chain: {error}"))?;
        if chain.first() != Some(&leaf) {
            return Err("HAP signer differs from the certificate declared in its device profile".into());
        }
    }
    Ok(())
}

pub(super) fn verified_hap(file_path: &Path) -> Result<ApplicationVerification, String> {
    let file = fs::File::open(file_path).map_err(|_| "cannot open signed HAP")?;
    let mapped = unsafe { MmapOptions::new().map(&file) }.map_err(|_| "cannot map signed HAP")?;
    ApplicationVerifier::new(&mapped)
        .verify(InputFormat::Zip)
        .map_err(|error| format!("signed HAP verification: {error}"))
}

pub(super) fn verify_installable_hap(file_path: &Path) -> Result<(), String> {
    let main = verified_hap(file_path)?;
    verify_profile_signer(&main)?;
    Ok(())
}

#[no_mangle]
pub extern "C" fn rcodex_verify_hap(
    file_path: *const c_char,
    error_buffer: *mut c_char,
    error_capacity: usize,
) -> i32 {
    match panic::catch_unwind(|| {
        let path = path(file_path)?;
        if path.to_ascii_lowercase().ends_with(".app") { verify_app(Path::new(&path), Path::new(&path)) }
        else { verify_installable_hap(Path::new(&path)) }
    }) {
        Ok(Ok(())) => {
            write_error(error_buffer, error_capacity, "");
            0
        }
        Ok(Err(error)) => {
            write_error(error_buffer, error_capacity, &error);
            1
        }
        Err(_) => {
            write_error(
                error_buffer,
                error_capacity,
                "verifier stopped unexpectedly",
            );
            2
        }
    }
}

/// 1 means a verified debug Profile embeds the same app certificate as the
/// existing AGC certificate chain; 0 means different; -1 means invalid.
#[no_mangle]
pub extern "C" fn rcodex_profile_matches_certificate(
    profile_path: *const c_char,
    certificate_path: *const c_char,
) -> i32 {
    match panic::catch_unwind(|| profile_matches_certificate(profile_path, certificate_path)) {
        Ok(Ok(true)) => 1,
        Ok(Ok(false)) => 0,
        _ => -1,
    }
}


fn module_permissions(module: &serde_json::Value) -> Vec<String> {
    module.pointer("/module/requestPermissions").and_then(|value| value.as_array())
        .into_iter().flatten().filter_map(|row| row.get("name").and_then(|value| value.as_str()))
        .filter(|name| name.starts_with("ohos.permission.") &&
            name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'.' || byte == b'_'))
        .map(str::to_owned).collect()
}

pub(super) fn installation_permissions(input: &Path) -> Result<String, String> {
    if input.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("app")) {
        let mut names = Vec::new();
        for (_, module) in stage_app_modules(input, input)? {
            let row: Vec<String> = serde_json::from_str(&installation_permissions(&module.0)?)
                .map_err(|_| "invalid APP permissions")?;
            names.extend(row);
        }
        names.sort(); names.dedup();
        return serde_json::to_string(&names).map_err(|_| "cannot encode APP permissions".into());
    }
    let mut archive = ZipArchive::new(fs::File::open(input).map_err(|_| "cannot open source HAP")?)
        .map_err(|_| "source HAP is not a ZIP")?;
    let module: serde_json::Value = serde_json::from_slice(
        &zip_entry(&mut archive, "module.json", 256 * 1024)?)
        .map_err(|_| "source HAP module.json is invalid")?;
    let mut permissions = module_permissions(&module);
    permissions.sort();
    permissions.dedup();
    serde_json::to_string(&permissions).map_err(|_| "cannot encode HAP permissions".into())
}

#[no_mangle]
pub extern "C" fn rcodex_read_install_permissions(input: *const c_char,
    output: *mut u8, capacity: usize, length: *mut usize,
    error: *mut c_char, error_capacity: usize) -> i32 {
    match panic::catch_unwind(|| installation_permissions(Path::new(&path(input)?))) {
        Ok(Ok(json)) if !output.is_null() && !length.is_null() && json.len() <= capacity => {
            unsafe {
                std::ptr::copy_nonoverlapping(json.as_ptr(), output, json.len());
                *length = json.len();
            }
            write_error(error, error_capacity, "");
            0
        }
        Ok(Ok(_)) => { write_error(error, error_capacity, "HAP permissions exceed output capacity"); 1 }
        Ok(Err(detail)) => { write_error(error, error_capacity, &detail); 1 }
        Err(_) => { write_error(error, error_capacity, "HAP permission reader stopped unexpectedly"); 2 }
    }
}

pub(super) fn zip_entry(archive: &mut ZipArchive<impl Read + std::io::Seek>,
    name: &str, limit: u64) -> Result<Vec<u8>, String> {
    let entry = archive.by_name(name)
        .map_err(|error| format!("{name} is missing: {error}"))?;
    if entry.size() > limit {
        return Err(format!("{name} exceeds the supported size"));
    }
    let mut bytes = Vec::with_capacity(entry.size() as usize);
    entry.take(limit + 1).read_to_end(&mut bytes)
        .map_err(|error| format!("cannot read {name}: {error}"))?;
    if bytes.len() as u64 > limit {
        return Err(format!("{name} exceeds the supported size"));
    }
    Ok(bytes)
}

const APP_LIMIT: u64 = 1024 * 1024 * 1024;

fn safe_package_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 1024 && !name.starts_with('/') &&
    !name.contains(['\\', '\0', ':']) && name.split('/').all(|part| !part.is_empty() && part != "." && part != "..")
}

pub(super) fn stage_app_modules(input: &Path, destination: &Path) -> Result<Vec<(String, PendingOutput)>, String> {
    crate::package::preflight_zip(input)?;
    if fs::metadata(input).map_err(|_| "cannot inspect APP size")?.len() > APP_LIMIT {
        return Err("APP file exceeds size limit".into());
    }
    let mut archive = ZipArchive::new(fs::File::open(input).map_err(|_| "cannot open APP")?)
        .map_err(|_| "APP is not a ZIP")?;
    let mut result = Vec::new();
    let mut total: u64 = 0;
    let mut identity = None;
    let mut names = std::collections::HashSet::new();
    let mut modules = std::collections::HashSet::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("APP entry: {e}"))?;
        let name = entry.name().to_owned();
        if name.to_ascii_lowercase().ends_with(".hsp") {
            return Err("暂不支持含 HSP 共享模块的 APP，请提供完整 HAP 安装包".into());
        }
        if !name.to_ascii_lowercase().ends_with(".hap") { continue; }
        total = total.checked_add(entry.size()).ok_or("APP module size overflow")?;
        if !safe_package_name(&name) || !names.insert(name.clone()) || entry.is_dir() ||
           entry.size() == 0 || total > APP_LIMIT || result.len() >= 32 ||
           entry.compressed_size() == 0 || entry.size() / entry.compressed_size() > 200 {
            return Err("unsafe or oversized APP module".into());
        }
        let staged = PendingOutput::beside(destination)?;
        let mut file = fs::File::create(&staged.0).map_err(|_| "cannot stage APP module")?;
        let expected = entry.size();
        let copied = std::io::copy(&mut entry.by_ref().take(expected + 1), &mut file)
            .map_err(|e| format!("APP extraction: {e}"))?;
        if copied != expected { return Err("APP module length mismatch".into()); }
        drop(file);
        crate::package::preflight_zip(&staged.0)?;
        let mut hap = ZipArchive::new(fs::File::open(&staged.0).map_err(|_| "cannot inspect APP module")?)
            .map_err(|_| "APP module is not a HAP")?;
        let manifest: serde_json::Value = serde_json::from_slice(&zip_entry(&mut hap, "module.json", 256 * 1024)?)
            .map_err(|_| "APP module manifest is invalid")?;
        let bundle = manifest.pointer("/app/bundleName").and_then(|v| v.as_str()).unwrap_or("");
        validate_bundle_name(bundle)?;
        let mut version = manifest.pointer("/app/versionCode").and_then(|v| v.as_u64()).unwrap_or(0);
        let has_pack = hap.file_names().any(|name| name == "pack.info");
        if has_pack {
            let pack: serde_json::Value = serde_json::from_slice(&zip_entry(&mut hap, "pack.info", 256 * 1024)?)
                .map_err(|_| "APP module pack.info is invalid")?;
            if pack.pointer("/summary/app/bundleName").and_then(|v| v.as_str()) != Some(bundle) {
                return Err("APP module pack.info bundle differs from manifest".into());
            }
            version = pack.pointer("/summary/app/version/code").and_then(|v| v.as_u64()).unwrap_or(0);
        }
        let module = manifest.pointer("/module/name").and_then(|v| v.as_str()).unwrap_or("");
        if version > 0 && !module.is_empty() && modules.insert(module.to_owned()) {
            let current = (bundle.to_owned(), version);
            if identity.as_ref().is_some_and(|old| old != &current) { return Err("APP modules have different bundle or version".into()); }
            identity = Some(current);
        } else { return Err("APP module name or version is invalid or duplicated".into()); }
        result.push((name, staged));
    }
    if result.is_empty() { return Err("APP contains no HAP modules".into()); }
    Ok(result)
}

fn verify_app(input: &Path, destination: &Path) -> Result<(), String> {
    for (_, module) in stage_app_modules(input, destination)? {
        verify_installable_hap(&module.0)?;
    }
    Ok(())
}

fn sign_app(input: &Path, output: &Path, key: *const c_char, cert: *const c_char,
            profile: *const c_char) -> Result<(), String> {
    let modules = stage_app_modules(input, output)?;
    let pending = PendingOutput::beside(output)?;
    let file = fs::File::create(&pending.0).map_err(|_| "cannot create signed APP")?;
    let mut writer = ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    for (name, module) in &modules {
        let signed = PendingOutput::beside(output)?;
        let from = std::ffi::CString::new(module.0.to_string_lossy().as_bytes()).map_err(|_| "invalid APP module path")?;
        let to = std::ffi::CString::new(signed.0.to_string_lossy().as_bytes()).map_err(|_| "invalid APP signed path")?;
        sign(from.as_ptr(), to.as_ptr(), key, cert, profile)?;
        writer.start_file(name, options).map_err(|e| format!("APP output: {e}"))?;
        let mut source = fs::File::open(&signed.0).map_err(|_| "cannot read signed APP module")?;
        std::io::copy(&mut source, &mut writer).map_err(|_| "cannot write signed APP module")?;
    }
    // Preserve APP package metadata; never carry source HAP bytes/signatures through.
    let mut original = ZipArchive::new(fs::File::open(input).map_err(|_| "cannot reopen APP")?)
        .map_err(|_| "invalid APP")?;
    for i in 0..original.len() {
        let entry = original.by_index(i).map_err(|_| "invalid APP metadata")?;
        if entry.name().eq("pack.info") {
            if entry.size() > 4 * 1024 * 1024 { return Err("APP pack.info exceeds limit".into()); }
            writer.raw_copy_file(entry).map_err(|_| "cannot preserve APP pack.info")?;
        }
    }
    writer.finish().map_err(|_| "cannot finish APP")?.sync_all().map_err(|_| "cannot sync APP")?;
    verify_app(&pending.0, output)?;
    fs::rename(&pending.0, output).map_err(|_| "cannot commit signed APP")?;
    Ok(())
}

pub(super) fn sign(
    input: *const c_char,
    output: *const c_char,
    private_key: *const c_char,
    certificates: *const c_char,
    profile: *const c_char,
) -> Result<(), String> {
    let input_path = path(input)?;
    let output_path = path(output)?;
    if input_path.to_ascii_lowercase().ends_with(".app") {
        if input_path == output_path || (Path::new(&output_path).exists() &&
            fs::canonicalize(&input_path).ok() == fs::canonicalize(&output_path).ok()) {
            return Err("input and output APP paths must differ".into());
        }
        return sign_app(Path::new(&input_path), Path::new(&output_path), private_key, certificates, profile);
    }
    let input = input_path;
    let output = output_path;
    let private_key = path(private_key)?;
    let certificates = path(certificates)?;
    let profile = path(profile)?;
    if input == output
        || (Path::new(&output).exists()
            && fs::canonicalize(&input).ok() == fs::canonicalize(&output).ok())
    {
        return Err("input and output HAP paths must differ".into());
    }
    let key_pem =
        Zeroizing::new(fs::read_to_string(private_key).map_err(|_| "cannot read private key")?);
    let chain_pem = fs::read(certificates).map_err(|_| "cannot read certificate chain")?;
    let profile_data = fs::read(profile).map_err(|_| "cannot read signed profile")?;
    let chain = SigningKey::cert_chain_from_bytes(&chain_pem)
        .map_err(|error| format!("certificate chain: {error}"))?;
    let content = ProfileVerifier::verify(&profile_data)
        .map_err(|error| format!("signed profile verification: {error}"))?.content;
    let chain = chain_for_profile(&content, chain)?;
    // The SDK verifier accepts a leaf-only CMS, but a 6.1 device rejected it
    // with 9568257. AGC's downloaded certificate contains the issuer chain.
    if chain.len() < 2 {
        return Err("certificate chain is incomplete".into());
    }
    let parsed = parse_ec_private_key(&key_pem)?;
    let leaf = chain.first().ok_or("certificate chain is empty")?;
    let certificate_key = certificate_public_key(leaf)?;
    if Some(parsed.public_key()) != certificate_key {
        return Err("private key does not match certificate".into());
    }
    let algorithm = parsed.signing_algorithm();
    let private_der = parsed.to_pkcs8_der()?;
    let material = SigningMaterial::from_der(
        private_der,
        chain,
        profile_data,
        algorithm,
    )
    .map_err(|error| format!("signing material: {error}"))?;
    let signer = HapSigner::new(
        material,
        SignOptions {
            compatible_version: 24,
            code_signing: true,
        },
    );
    let destination = Path::new(&output);
    let pending = PendingOutput::beside(destination)?;
    signer
        .sign_file(Path::new(&input), &pending.0)
        .map_err(|error| format!("HAP signing: {error}"))?;
    verify_installable_hap(&pending.0)?;
    let signed = fs::File::open(&pending.0).map_err(|_| "cannot reopen signed HAP")?;
    signed.sync_all().map_err(|_| "cannot sync signed HAP")?;
    fs::rename(&pending.0, destination).map_err(|_| "cannot commit signed HAP")?;
    Ok(())
}

fn write_error(buffer: *mut c_char, capacity: usize, message: &str) {
    if buffer.is_null() || capacity == 0 {
        return;
    }
    let bytes = message.as_bytes();
    let len = bytes.len().min(capacity - 1);
    unsafe {
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), buffer.cast(), len);
        *buffer.add(len) = 0;
    }
}

/// Returns 0 only after cryptographic verification of the produced HAP.
/// Errors are copied into a caller-owned, NUL-terminated buffer.
#[no_mangle]
pub extern "C" fn rcodex_sign_hap(
    input: *const c_char,
    output: *const c_char,
    private_key: *const c_char,
    certificates: *const c_char,
    profile: *const c_char,
    error_buffer: *mut c_char,
    error_capacity: usize,
) -> i32 {
    match panic::catch_unwind(|| sign(input, output, private_key, certificates, profile)) {
        Ok(Ok(())) => {
            write_error(error_buffer, error_capacity, "");
            0
        }
        Ok(Err(error)) => {
            write_error(error_buffer, error_capacity, &error);
            1
        }
        Err(_) => {
            write_error(error_buffer, error_capacity, "signer stopped unexpectedly");
            2
        }
    }
}
