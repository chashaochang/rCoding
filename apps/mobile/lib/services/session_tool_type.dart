/// 将协议工具名规范为 Timeline 类型；只查结构化字段，不猜命令或输出正文。
String? normalizeSessionToolType(Object? value) {
  if (value is! String || value.length > 128) return null;
  return switch (value.trim().toLowerCase()) {
    'shell' || 'bash' || 'commandexecution' || 'exec_command' => 'shell',
    'read' || 'read_file' => 'read',
    'write' || 'write_file' => 'write',
    'edit' || 'multiedit' || 'edit_file' || 'apply_patch' => 'edit',
    'search' || 'grep' || 'glob' || 'websearch' => 'search',
    'fetch' || 'webfetch' => 'fetch',
    'subagent' || 'task' || 'agent' => 'subagent',
    'hook' => 'hook',
    'file-change' || 'filechange' => 'file-change',
    'plain-text' => 'plain-text',
    _ => null,
  };
}
