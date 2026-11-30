const SPECIAL_FILE_NAMES = new Map([
  ["dockerfile", { id: "dockerfile", label: "Dockerfile" }],
  ["makefile", { id: "shell", label: "Makefile" }],
  ["cmakelists.txt", { id: "cmake", label: "CMake" }],
  ["gradle.properties", { id: "properties", label: "Properties" }],
  ["podfile", { id: "ruby", label: "Ruby" }],
  ["gemfile", { id: "ruby", label: "Ruby" }],
  ["nginx.conf", { id: "nginx", label: "Nginx" }],
]);

const EXTENSION_LANGUAGES = new Map([
  ["ts", { id: "typescript", label: "TypeScript" }],
  ["tsx", { id: "typescript-jsx", label: "TypeScript JSX" }],
  ["js", { id: "javascript", label: "JavaScript" }],
  ["jsx", { id: "javascript-jsx", label: "JavaScript JSX" }],
  ["mjs", { id: "javascript", label: "JavaScript" }],
  ["cjs", { id: "javascript", label: "JavaScript" }],
  ["html", { id: "html", label: "HTML" }],
  ["htm", { id: "html", label: "HTML" }],
  ["css", { id: "css", label: "CSS" }],
  ["scss", { id: "scss", label: "SCSS" }],
  ["sass", { id: "scss", label: "Sass" }],
  ["json", { id: "json", label: "JSON" }],
  ["jsonc", { id: "javascript", label: "JSON with Comments" }],
  ["md", { id: "markdown", label: "Markdown" }],
  ["markdown", { id: "markdown", label: "Markdown" }],
  ["py", { id: "python", label: "Python" }],
  ["java", { id: "java", label: "Java" }],
  ["c", { id: "cpp", label: "C" }],
  ["h", { id: "cpp", label: "C/C++ Header" }],
  ["cc", { id: "cpp", label: "C++" }],
  ["cpp", { id: "cpp", label: "C++" }],
  ["cxx", { id: "cpp", label: "C++" }],
  ["hpp", { id: "cpp", label: "C++ Header" }],
  ["rs", { id: "rust", label: "Rust" }],
  ["sql", { id: "sql", label: "SQL" }],
  ["xml", { id: "xml", label: "XML" }],
  ["svg", { id: "xml", label: "SVG" }],
  ["dart", { id: "dart", label: "Dart" }],
  ["kt", { id: "kotlin", label: "Kotlin" }],
  ["kts", { id: "kotlin", label: "Kotlin Script" }],
  ["go", { id: "go", label: "Go" }],
  ["sh", { id: "shell", label: "Shell" }],
  ["bash", { id: "shell", label: "Shell" }],
  ["zsh", { id: "shell", label: "Shell" }],
  ["fish", { id: "shell", label: "Shell" }],
  ["yaml", { id: "yaml", label: "YAML" }],
  ["yml", { id: "yaml", label: "YAML" }],
  ["toml", { id: "toml", label: "TOML" }],
  ["ps1", { id: "powershell", label: "PowerShell" }],
  ["psm1", { id: "powershell", label: "PowerShell" }],
  ["rb", { id: "ruby", label: "Ruby" }],
  ["swift", { id: "swift", label: "Swift" }],
  ["diff", { id: "diff", label: "Diff" }],
  ["patch", { id: "diff", label: "Diff" }],
  ["properties", { id: "properties", label: "Properties" }],
  ["proto", { id: "protobuf", label: "Protocol Buffers" }],
  ["conf", { id: "nginx", label: "Config" }],
]);

export function languageDescriptorForFile(fileName) {
  const normalizedName = String(fileName || "").trim().split(/[\\/]/).pop()?.toLowerCase() || "";
  const special = SPECIAL_FILE_NAMES.get(normalizedName);
  if (special) {
    return special;
  }
  const extension = normalizedName.includes(".") ? normalizedName.split(".").pop() : "";
  return EXTENSION_LANGUAGES.get(extension) || { id: "plain-text", label: "纯文本" };
}

const FENCE_ALIASES = new Map([
  ["javascript", "js"],
  ["typescript", "ts"],
  ["python", "py"],
  ["shell", "sh"],
  ["bash", "sh"],
  ["c++", "cpp"],
  ["html", "html"],
  ["text", "txt"],
  ["plaintext", "txt"],
]);

export function languageDescriptorForFence(value) {
  const hint = String(value || "").trim().toLowerCase();
  if (!/^[a-z0-9+#-]{1,32}$/.test(hint)) return { id: "plain-text", label: "代码" };
  const descriptor = languageDescriptorForFile(`code.${FENCE_ALIASES.get(hint) || hint}`);
  return descriptor.id === "plain-text" ? { id: "plain-text", label: "代码" } : descriptor;
}
