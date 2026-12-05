use sha2::{Digest, Sha256};
use std::{fs, path::{Path, PathBuf}};

fn visit(root: &Path, directory: &Path, files: &mut Vec<String>) {
    for entry in fs::read_dir(directory).expect("无法读取原生源码目录") {
        let entry = entry.unwrap();
        let name = entry.file_name();
        if name == "target" || name == ".git" { continue; }
        let kind = entry.file_type().unwrap();
        if kind.is_dir() { visit(root, &entry.path(), files); }
        else if kind.is_file() && (name.to_string_lossy().ends_with(".rs") || name == "Cargo.toml" || name == "Cargo.lock") {
            files.push(entry.path().strip_prefix(root).unwrap().to_str().unwrap().replace('\\', "/"));
        }
    }
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let root = manifest.parent().unwrap();
    let mut files = Vec::new(); visit(root, root, &mut files); files.sort();
    let mut hash = Sha256::new();
    for file in files {
        let path = root.join(&file);
        println!("cargo:rerun-if-changed={}", path.display());
        hash.update(file.as_bytes()); hash.update([0]);
        hash.update(fs::read(path).unwrap()); hash.update([0]);
    }
    // 指纹编入 Rust 本体，NAPI 加载时必须与 Hvigor 看到的输入一致，拒绝旧库混入。
    println!("cargo:rustc-env=RCODEX_NATIVE_SOURCE_SHA256={:x}", hash.finalize());
}
