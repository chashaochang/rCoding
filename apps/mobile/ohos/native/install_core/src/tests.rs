use super::*;
use std::io::{Cursor, Read};
use p256::pkcs8::DecodePrivateKey;
use x509_cert::der::{Decode, EncodePem};
use hapsigner::{ProfileSigner, SigningAlgorithm, SigningKey};
use zip::{ZipArchive, ZipWriter, write::SimpleFileOptions};

fn archive(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    for (name, bytes) in entries {
        writer.start_file(*name, SimpleFileOptions::default()).unwrap();
        writer.write_all(bytes).unwrap();
    }
    writer.finish().unwrap().into_inner()
}
    fn synthetic_chain_with_serial(leaf_is_p384: bool, serial: u32) -> (String, String) {
        use p256::pkcs8::{EncodePrivateKey, EncodePublicKey};
        use x509_cert::builder::{Builder, CertificateBuilder, Profile};
        use x509_cert::der::{pem::LineEnding, EncodePem};
        use x509_cert::name::Name;
        use x509_cert::serial_number::SerialNumber;
        use x509_cert::spki::SubjectPublicKeyInfoOwned;
        use x509_cert::time::Validity;
        use std::{str::FromStr, time::Duration};

        let mut root_scalar = [0u8; 48];
        root_scalar[47] = 7;
        let root_key = p384::SecretKey::from_slice(&root_scalar).unwrap();
        let root_signer = p384::ecdsa::SigningKey::from(root_key);
        let root_name = Name::from_str("CN=Test Root,O=Qingqi,C=CN").unwrap();
        let root_spki = root_signer.verifying_key().to_public_key_der().unwrap();
        let root_public = SubjectPublicKeyInfoOwned::try_from(root_spki.as_bytes()).unwrap();
        // All serial variants must share the exact issuer DER even across a clock-second boundary.
        static VALIDITY: std::sync::OnceLock<Validity> = std::sync::OnceLock::new();
        let validity = *VALIDITY.get_or_init(|| Validity::from_now(Duration::from_secs(3600)).unwrap());
        let root = CertificateBuilder::new(Profile::Root, SerialNumber::from(1u32),
            validity, root_name.clone(), root_public, &root_signer).unwrap()
            .build::<p384::ecdsa::DerSignature>().unwrap();

        let mut leaf_scalar = [0u8; 48];
        leaf_scalar[47] = 9;
        let (leaf_pem, leaf_spki) = if leaf_is_p384 {
            let key = p384::SecretKey::from_slice(&leaf_scalar).unwrap();
            let pem = key.to_pkcs8_pem(LineEnding::LF).unwrap().to_string();
            let spki = key.public_key().to_public_key_der().unwrap();
            (pem, spki.as_bytes().to_vec())
        } else {
            let key = p256::SecretKey::from_slice(&leaf_scalar[16..]).unwrap();
            let pem = key.to_pkcs8_pem(LineEnding::LF).unwrap().to_string();
            let spki = key.public_key().to_public_key_der().unwrap();
            (pem, spki.as_bytes().to_vec())
        };
        let leaf_public = SubjectPublicKeyInfoOwned::try_from(leaf_spki.as_slice()).unwrap();
        let leaf = CertificateBuilder::new(Profile::Leaf {
            issuer: root_name,
            enable_key_agreement: false,
            enable_key_encipherment: false,
        }, SerialNumber::from(serial), validity,
            Name::from_str("CN=Test App,O=Qingqi,C=CN").unwrap(),
            leaf_public, &root_signer).unwrap()
            .build::<p384::ecdsa::DerSignature>().unwrap();
        // AGC downloads often put the P-384 root before the P-256 leaf.
        let chain = root.to_pem(LineEnding::LF).unwrap() + &leaf.to_pem(LineEnding::LF).unwrap();
        (leaf_pem, chain)

    }

fn module(name: &str, version: u32) -> Vec<u8> {
    let manifest = json!({"app":{"bundleName":"com.example.test","versionCode":version},
        "module":{"name":name,"requestPermissions":[{"name":"ohos.permission.INTERNET"}]}}).to_string();
    archive(&[("module.json", manifest.as_bytes()), ("ets/modules.abc", b"test-only-bytecode")])
}

#[test]
fn hap_and_multimodule_app_really_sign_verify_and_reject_tampering() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("harmony-install"); fs::create_dir(&root).unwrap();
    let (key_pem, cert_pem) = synthetic_chain_with_serial(false, 2);
    let key = p256::SecretKey::from_pkcs8_pem(&key_pem).unwrap();
    let chain = SigningKey::cert_chain_from_bytes(cert_pem.as_bytes()).unwrap();
    let leaf = x509_cert::Certificate::from_der(&chain[0]).unwrap().to_pem(LineEnding::LF).unwrap();
    let profile = json!({"type":"debug","version-code":2,"version-name":"2.0.0","uuid":"test-only",
        "bundle-info":{"bundle-name":"com.example.test","development-certificate":leaf,
        "developer-id":"test-only","app-identifier":"test-only","apl":"normal","app-feature":"hos_normal_app"},
        "validity":{"not-before":1,"not-after":4102444800u64},
        "debug-info":{"device-id-type":"udid","device-ids":["0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"]},
        "acls":{"allowed-acls":[]},"permissions":{"restricted-permissions":[]}});
    let signed_profile = ProfileSigner::new(SigningKey {
        private_key_der:key.to_pkcs8_der().unwrap().as_bytes().to_vec(),
        cert_chain: chain,
    }, SigningAlgorithm::EcdsaSha256).sign(profile.to_string().as_bytes()).unwrap();
    fs::write(root.join("key.pem"),key_pem).unwrap();fs::write(root.join("cert.cer"),cert_pem).unwrap();
    fs::write(root.join("profile.p7b"),signed_profile).unwrap();
    for extension in ["hap", "app"] {
        let input = format!("input.{extension}"); let output=format!("output.{extension}");
        let bytes = if extension=="hap" {module("entry",1)} else {
            archive(&[("entry.hap",&module("entry",1)),("feature.hap",&module("feature",1))])
        };
        fs::write(root.join(&input),&bytes).unwrap();
        let request=json!({"root":root,"operation":"sign","input":input,"output":output,
            "key":"key.pem","certificate":"cert.cer","profile":"profile.p7b",
            "udid":"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"});
        execute(&request).unwrap();
        package::verify(&root.join(&output)).unwrap();
        assert_eq!(fs::read(root.join(&input)).unwrap(),bytes,"原始安装包必须保留不变");
        let signed_hap = if extension=="hap" {fs::read(root.join(&output)).unwrap()} else {
            let mut z=ZipArchive::new(fs::File::open(root.join(&output)).unwrap()).unwrap();
            let mut out=Vec::new();z.by_name("feature.hap").unwrap().read_to_end(&mut out).unwrap();out
        };
        let mut tampered=signed_hap.clone();tampered[35]^=1;
        fs::write(root.join("tampered.hap"),tampered).unwrap();
        assert!(package::verify(&root.join("tampered.hap")).is_err());
    }
}

#[test]
fn rejects_mixed_app_versions_and_unsafe_archive_paths() {
    let temp=tempfile::tempdir().unwrap();let path=temp.path().join("bad.app");
    for bytes in [archive(&[("entry.hap",&module("entry",1)),("feature.hap",&module("feature",2))]),
        archive(&[("../entry.hap",&module("entry",1))]),archive(&[("entry.hap",&module("entry",1)),("other.hap",&module("entry",1))])] {
        fs::write(&path,bytes).unwrap();assert!(package::inspect(&path).is_err());
    }
    let path=temp.path().join("unsafe.hap");
    fs::write(&path,archive(&[("../payload",b"unsafe")])).unwrap();
    assert!(package::inspect(&path).is_err());
}

#[test]
fn local_hdc_host_rejects_clients_without_process_token() {
    use std::net::TcpStream;
    use std::time::Duration;
    let root=tempfile::tempdir().unwrap();
    let port=qingqi_hdc_transport::start(root.path(),38710).unwrap();
    let mut unauthorized=TcpStream::connect(("127.0.0.1",port)).unwrap();
    unauthorized.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    unauthorized.write_all(&[0u8;32]).unwrap();
    let mut response=[0u8;1];
    assert!(matches!(unauthorized.read(&mut response),Ok(0)|Err(_)));
    let authorized=qingqi_hdc_transport::command(port,&["list".into(),"targets".into()],Duration::from_secs(5));
    assert!(authorized.is_ok(),"{authorized:?}");
}

#[test]
fn rejects_zip_resource_limits_before_loading_payload() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("bounded.hap");
    let original = module("entry", 1);
    for variant in 0..5 {
        let mut bytes = original.clone();
        let end = bytes.len() - 22;
        match variant {
            0 => bytes[end+10..end+12].copy_from_slice(&u16::MAX.to_le_bytes()),
            1 => bytes[end+12..end+16].copy_from_slice(&(33u32*1024*1024).to_le_bytes()),
            2 => bytes[end+4] = 1,
            3 => bytes[end+16..end+20].copy_from_slice(&u32::MAX.to_le_bytes()),
            _ => bytes[end-20..end-16].copy_from_slice(b"PK\x06\x07"),
        }
        fs::write(&path, bytes).unwrap();
        assert!(package::preflight_zip(&path).is_err(), "尾目录边界 {variant}");
    }
    // 只篡改中央目录声明的大小；测试本身不分配超大缓冲区。
    let mut bytes = original;
    let central = bytes.windows(4).enumerate().filter_map(|(i,b)| (b == b"PK\x01\x02").then_some(i)).last().unwrap();
    bytes[central+24..central+28].copy_from_slice(&(257u32*1024*1024).to_le_bytes());
    fs::write(&path, bytes).unwrap();
    assert!(package::inspect(&path).unwrap_err().contains("256 MiB"));
    let file = fs::File::create(&path).unwrap();
    file.set_len(package::MAX_PACKAGE + 1).unwrap();
    assert!(package::preflight_zip(&path).is_err());
    let app = temp.path().join("unsupported.app");
    fs::write(&app, archive(&[("entry.hap", &module("entry",1)), ("shared.hsp", b"unsupported")])).unwrap();
    assert!(package::inspect(&app).is_err());
}
