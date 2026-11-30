import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const INTER_VERSION = "5.2.8";
const MARKED_VERSION = "18.0.11";
const EXPECTED_INTER_FONT_COUNT = 7;
const CODE_READER_PACKAGES = [
  "@codemirror/state",
  "@codemirror/view",
  "@codemirror/search",
  "@codemirror/language",
  "@codemirror/lang-javascript",
  "@codemirror/lang-html",
  "@codemirror/lang-css",
  "@codemirror/lang-json",
  "@codemirror/lang-markdown",
  "@codemirror/lang-python",
  "@codemirror/lang-java",
  "@codemirror/lang-cpp",
  "@codemirror/lang-rust",
  "@codemirror/lang-sql",
  "@codemirror/lang-xml",
  "@codemirror/legacy-modes",
];

const gatewayRoot = path.resolve(import.meta.dirname, "..");
const nodeModulesDir = path.join(gatewayRoot, "node_modules");
const vendorDir = path.join(gatewayRoot, "src", "console-assets", "vendor");

function isPathInside(parent, child) {
  const relativePath = path.relative(parent, child);
  return relativePath === "" || (!relativePath.startsWith("..") && !path.isAbsolute(relativePath));
}

async function readPackage(packageDir, expectedName, expectedVersion) {
  const packagePath = path.join(packageDir, "package.json");
  const packageJson = JSON.parse(await fs.readFile(packagePath, "utf8"));
  if (packageJson.name !== expectedName || packageJson.version !== expectedVersion) {
    throw new Error(
      `Console vendor 依赖版本异常: 期望 ${expectedName}@${expectedVersion}，实际 ${packageJson.name}@${packageJson.version}`,
    );
  }
  return packageJson;
}

function extractFontReferences(css) {
  const references = [];
  for (const match of css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)) {
    const reference = match[2].trim();
    if (
      reference.startsWith("http://")
      || reference.startsWith("https://")
      || reference.startsWith("data:")
      || path.isAbsolute(reference)
      || path.extname(reference).toLowerCase() !== ".woff2"
    ) {
      throw new Error(`Inter CSS 包含不允许的字体地址: ${reference}`);
    }
    references.push(reference);
  }

  if (references.length !== EXPECTED_INTER_FONT_COUNT || new Set(references).size !== references.length) {
    throw new Error(
      `Inter CSS 字体引用数量异常: 期望 ${EXPECTED_INTER_FONT_COUNT}，实际 ${references.length}`,
    );
  }
  return references;
}

export async function syncConsoleVendor() {
  const interPackageDir = path.join(nodeModulesDir, "@fontsource-variable", "inter");
  const markedPackageDir = path.join(nodeModulesDir, "marked");
  const markedPackage = await readPackage(markedPackageDir, "marked", MARKED_VERSION);
  const interPackage = await readPackage(
    interPackageDir,
    "@fontsource-variable/inter",
    INTER_VERSION,
  );
  const codeReaderPackages = await Promise.all(CODE_READER_PACKAGES.map(async (packageName) => {
    const packageDir = path.join(nodeModulesDir, ...packageName.split("/"));
    const packageJson = JSON.parse(await fs.readFile(path.join(packageDir, "package.json"), "utf8"));
    return {
      name: packageName,
      version: packageJson.version,
      license: packageJson.license,
    };
  }));

  const interCssSource = path.join(interPackageDir, "wght.css");
  const interCss = await fs.readFile(interCssSource, "utf8");
  const fontReferences = extractFontReferences(interCss);

  await fs.rm(vendorDir, { recursive: true, force: true });
  const interTargetDir = path.join(vendorDir, `inter-${INTER_VERSION}`);
  await fs.mkdir(interTargetDir, { recursive: true });
  await fs.writeFile(path.join(interTargetDir, "wght.css"), interCss);

  // 仅复制 CSS 实际引用的字体子集，避免把完整字体包带入 Gateway。
  for (const reference of fontReferences) {
    const sourcePath = path.resolve(path.dirname(interCssSource), reference);
    if (!isPathInside(interPackageDir, sourcePath)) {
      throw new Error(`Inter 字体路径越界: ${reference}`);
    }
    await fs.access(sourcePath);

    const targetPath = path.resolve(interTargetDir, reference);
    if (!isPathInside(interTargetDir, targetPath)) {
      throw new Error(`Inter 字体目标路径越界: ${reference}`);
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.copyFile(sourcePath, targetPath);
  }

  await fs.copyFile(
    path.join(interPackageDir, "LICENSE"),
    path.join(interTargetDir, "LICENSE"),
  );
  await fs.copyFile(path.join(markedPackageDir, "lib/marked.esm.js"), path.join(vendorDir, `marked-${MARKED_VERSION}.mjs`));
  await fs.copyFile(path.join(markedPackageDir, "LICENSE"), path.join(vendorDir, `marked-${MARKED_VERSION}-LICENSE.txt`));

  const notices = [
    "Console third-party runtime assets",
    "",
    `@fontsource-variable/inter ${interPackage.version}`,
    `License: ${interPackage.license}`,
    `License file: inter-${INTER_VERSION}/LICENSE`,
    "",
    "CodeMirror 6 code reader bundle",
    ...codeReaderPackages.flatMap((packageJson) => [
      `${packageJson.name} ${packageJson.version}`,
      `License: ${packageJson.license}`,
      `Source package: https://www.npmjs.com/package/${packageJson.name}`,
      "",
    ]),
    `Marked ${markedPackage.version}`,
    `License: ${markedPackage.license}`,
    `License file: marked-${MARKED_VERSION}-LICENSE.txt`,
  ].join("\n");
  await fs.writeFile(path.join(vendorDir, "THIRD_PARTY_LICENSES.txt"), notices);
}

const entryPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === entryPath) {
  await syncConsoleVendor();
}
