const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function sourceHash(root) {
  const files = [];
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === 'target' || entry.name === '.git') continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile() && (entry.name.endsWith('.rs') || ['Cargo.toml', 'Cargo.lock'].includes(entry.name))) {
        files.push(path.relative(root, full).split(path.sep).join('/'));
      }
    }
  }
  visit(root);
  const hash = crypto.createHash('sha256');
  for (const file of files.sort()) hash.update(file).update('\0').update(fs.readFileSync(path.join(root, file))).update('\0');
  return hash.digest('hex');
}

function prepare(entryDirectory) {
  const hash = sourceHash(path.resolve(entryDirectory, '../native'));
  const header = path.join(entryDirectory, 'src/main/cpp/native_source_hash.h');
  const content = '// 自动生成：外部 Rust 源码变化必须使 Hvigor 原生任务失效。\n' +
    '#define RCODEX_NATIVE_SOURCE_SHA256 "' + hash + '"\n';
  if (!fs.existsSync(header) || fs.readFileSync(header, 'utf8') !== content) fs.writeFileSync(header, content);
  return hash;
}

module.exports = { sourceHash, prepare };
