import { EditorState, Compartment, StateEffect } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import {
  defaultHighlightStyle,
  syntaxHighlighting,
  StreamLanguage,
} from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { javascript } from "@codemirror/lang-javascript";
import { html } from "@codemirror/lang-html";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { java } from "@codemirror/lang-java";
import { cpp } from "@codemirror/lang-cpp";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { dart, kotlin } from "@codemirror/legacy-modes/mode/clike";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { yaml } from "@codemirror/legacy-modes/mode/yaml";
import { dockerFile } from "@codemirror/legacy-modes/mode/dockerfile";
import { go } from "@codemirror/legacy-modes/mode/go";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { powerShell } from "@codemirror/legacy-modes/mode/powershell";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { diff } from "@codemirror/legacy-modes/mode/diff";
import { properties } from "@codemirror/legacy-modes/mode/properties";
import { protobuf } from "@codemirror/legacy-modes/mode/protobuf";
import { nginx } from "@codemirror/legacy-modes/mode/nginx";
import { sass } from "@codemirror/legacy-modes/mode/sass";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { languageDescriptorForFile } from "../src/console-assets/console-code-language.js";
import {
  splitUnifiedDiffContent,
  unifiedDiffChangeLines,
} from "../src/console-assets/console-diff-parser.js";

const legacyLanguages = {
  dart,
  kotlin,
  shell,
  yaml,
  dockerfile: dockerFile,
  go,
  toml,
  powershell: powerShell,
  ruby,
  swift,
  diff,
  properties,
  protobuf,
  nginx,
  scss: sass,
};

function languageExtension(fileName) {
  const descriptor = languageDescriptorForFile(fileName);
  switch (descriptor.id) {
    case "typescript": return javascript({ typescript: true });
    case "typescript-jsx": return javascript({ typescript: true, jsx: true });
    case "javascript": return javascript();
    case "javascript-jsx": return javascript({ jsx: true });
    case "html": return html();
    case "css": return css();
    case "json": return json();
    case "markdown": return markdown();
    case "python": return python();
    case "java": return java();
    case "cpp": return cpp();
    case "rust": return rust();
    case "sql": return sql();
    case "xml": return xml();
    default: {
      const parser = legacyLanguages[descriptor.id];
      return parser ? StreamLanguage.define(parser) : [];
    }
  }
}

export function highlightCodeTokens(content, languageId) {
  const text = String(content || "");
  if (!text || text.length > 16_384) return null;
  const extensions = {
    javascript: "js", typescript: "ts", "javascript-jsx": "jsx", "typescript-jsx": "tsx",
    python: "py", shell: "sh", cpp: "cpp", markdown: "md", kotlin: "kt",
    powershell: "ps1", dockerfile: "Dockerfile",
  };
  const extension = languageExtension(languageId === "dockerfile"
    ? "Dockerfile"
    : `code.${extensions[languageId] || languageId}`);
  const parser = extension?.language?.parser || extension?.parser;
  if (!parser) return null;
  const tokens = [];
  let offset = 0;
  highlightTree(parser.parse(text), classHighlighter, (from, to, className) => {
    if (from > offset) tokens.push({ text: text.slice(offset, from), className: "" });
    tokens.push({ text: text.slice(from, to), className });
    offset = to;
  });
  if (offset < text.length) tokens.push({ text: text.slice(offset), className: "" });
  return tokens;
}

const readerTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--code-reader-bg, #ffffff)",
    color: "var(--code-reader-text, #172033)",
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--font-size-code)",
    fontVariantLigatures: "none",
    lineHeight: "var(--line-height-code)",
  },
  ".cm-gutters": {
    backgroundColor: "var(--code-reader-gutter, #f5f7fa)",
    color: "var(--code-reader-muted, #7a8496)",
    borderRight: "1px solid var(--code-reader-border, #dfe4ea)",
  },
  ".cm-activeLine, .cm-activeLineGutter": {
    backgroundColor: "var(--code-reader-active, rgba(49, 94, 251, 0.08))",
  },
  ".cm-panel.cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px",
    // CodeMirror 的关闭按钮绝对定位在右上角，右侧预留点击区避免覆盖搜索操作。
    padding: "8px 48px 8px 10px",
    backgroundColor: "var(--code-reader-gutter, #f5f7fa)",
    color: "var(--code-reader-text, #172033)",
    borderBottom: "1px solid var(--code-reader-border, #dfe4ea)",
  },
  ".cm-search .cm-textfield[name=search]": {
    flex: "1 1 220px",
    width: "auto",
    minWidth: "120px",
    minHeight: "40px",
    padding: "0 11px",
    backgroundColor: "var(--code-reader-bg, #ffffff)",
    color: "inherit",
  },
  ".cm-search .cm-button": {
    width: "auto",
    minHeight: "32px",
    padding: "0 10px",
    whiteSpace: "nowrap",
  },
  ".cm-search label": {
    display: "inline-flex",
    alignItems: "center",
    gap: "5px",
    width: "auto",
    whiteSpace: "nowrap",
  },
  ".cm-search input[type=checkbox]": {
    width: "14px",
    minWidth: "14px",
    height: "14px",
    padding: "0",
    margin: "0",
  },
  ".cm-search button[name=close]": {
    width: "32px",
    minWidth: "32px",
    height: "32px",
    padding: "0",
  },
  ".cm-content": { caretColor: "transparent" },
  ".cm-focused": { outline: "none" },
  ".cm-line.cm-diff-added": {
    backgroundColor: "color-mix(in srgb, var(--green) 12%, transparent)",
  },
  ".cm-line.cm-diff-removed": {
    backgroundColor: "color-mix(in srgb, var(--red) 12%, transparent)",
  },
  ".cm-line.cm-diff-hunk": {
    backgroundColor: "color-mix(in srgb, var(--blue) 10%, transparent)",
    color: "var(--blue)",
  },
  ".cm-line.cm-diff-meta": {
    color: "var(--code-reader-muted, #7a8496)",
  },
  ".cm-line.cm-diff-filler": {
    backgroundColor: "var(--code-reader-gutter, #f5f7fa)",
  },
});

function lineDecorationExtension(content, lineClasses = []) {
  const ranges = [];
  let offset = 0;
  String(content || "").split("\n").forEach((line, index) => {
    const className = lineClasses[index];
    if (className && className !== "context") {
      ranges.push(Decoration.line({ class: `cm-diff-${className}` }).range(offset));
    }
    offset += line.length + 1;
  });
  return ranges.length > 0
    ? EditorView.decorations.of(Decoration.set(ranges, true))
    : [];
}

export function createReadOnlyCodeReader({
  parent,
  content,
  fileName,
  lineWrapping = false,
  lineNumberValues,
  lineClasses,
}) {
  const wrapping = new Compartment();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: content,
      extensions: [
        EditorState.readOnly.of(true),
        EditorState.phrases.of({
          "Find": "搜索",
          "next": "下一个",
          "previous": "上一个",
          "all": "全选",
          "match case": "区分大小写",
          "regexp": "正则",
          "by word": "全词",
          "close": "关闭",
        }),
        EditorView.editable.of(false),
        lineNumbers({
          formatNumber: (lineNumber) => {
            const value = lineNumberValues?.[lineNumber - 1];
            return value === null || value === undefined ? (lineNumberValues ? "" : String(lineNumber)) : String(value);
          },
        }),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        search({ top: true }),
        keymap.of(searchKeymap),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        languageExtension(fileName),
        readerTheme,
        lineDecorationExtension(content, lineClasses),
        wrapping.of(lineWrapping ? EditorView.lineWrapping : []),
      ],
    }),
  });

  return {
    destroy() {
      view.destroy();
    },
    focus() {
      view.focus();
    },
    openSearch() {
      openSearchPanel(view);
    },
    appendContent(chunk, options = {}) {
      const text = String(chunk || "");
      if (!text) return;
      const from = view.state.doc.length;
      const separator = from > 0 ? "\n" : "";
      const extension = lineDecorationExtension(text, options.lineClasses);
      view.dispatch({
        changes: { from, insert: `${separator}${text}` },
        effects: extension.length === 0 ? [] : StateEffect.appendConfig.of(extension),
      });
    },
    revealLine(lineNumber, columnNumber = 1) {
      const safeLine = Math.min(
        view.state.doc.lines,
        Math.max(1, Math.trunc(Number(lineNumber) || 1)),
      );
      const line = view.state.doc.line(safeLine);
      const safeColumn = Math.max(1, Math.trunc(Number(columnNumber) || 1));
      const position = Math.min(line.to, line.from + safeColumn - 1);
      view.dispatch({
        selection: { anchor: position },
        effects: EditorView.scrollIntoView(position, { y: "center" }),
      });
    },
    setLineWrapping(enabled) {
      view.dispatch({
        effects: wrapping.reconfigure(enabled ? EditorView.lineWrapping : []),
      });
    },
    scrollElement() {
      return view.scrollDOM;
    },
  };
}

function unifiedLineClasses(content) {
  return String(content || "").split("\n").map((line) => {
    if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("diff --git") || line.startsWith("index ")) return "meta";
    if (line.startsWith("@@")) return "hunk";
    if (line.startsWith("+")) return "added";
    if (line.startsWith("-")) return "removed";
    return "context";
  });
}

function createChangeNavigator(readers, changeLines) {
  let index = -1;
  function reveal(delta) {
    if (changeLines.length === 0) return;
    index = (index + delta + changeLines.length) % changeLines.length;
    for (const reader of readers) reader.revealLine(changeLines[index]);
  }
  return {
    revealNextChange: () => reveal(1),
    revealPreviousChange: () => reveal(-1),
  };
}

export function createReadOnlyDiffReader({
  parent,
  content,
  fileName,
  lineWrapping = false,
}) {
  const reader = createReadOnlyCodeReader({
    parent,
    content,
    fileName: `${fileName || "changes"}.diff`,
    lineWrapping,
    lineClasses: unifiedLineClasses(content),
  });
  const changeLines = unifiedDiffChangeLines(content);
  const navigator = createChangeNavigator([reader], changeLines);
  return {
    ...reader,
    ...navigator,
    appendChunk(chunk) {
      const startLine = String(content || "").split("\n").length;
      const nextLines = unifiedDiffChangeLines(chunk).map((line) => startLine + line);
      changeLines.push(...nextLines);
      reader.appendContent(chunk, { lineClasses: unifiedLineClasses(chunk) });
    },
  };
}

export function createReadOnlySplitDiffReader({
  parent,
  content,
  fileName,
  lineWrapping = false,
  labels = {},
  oldLineStart,
  newLineStart,
}) {
  const parsed = splitUnifiedDiffContent(content, {
    oldLine: oldLineStart,
    newLine: newLineStart,
  });
  const document = parent.ownerDocument;
  const wrapper = document.createElement("div");
  wrapper.className = "rcoding-split-diff";

  function pane(label) {
    const container = document.createElement("section");
    container.className = "rcoding-split-diff-pane";
    const heading = document.createElement("span");
    heading.className = "rcoding-split-diff-label";
    heading.textContent = label;
    const editor = document.createElement("div");
    editor.className = "rcoding-split-diff-editor";
    container.append(heading, editor);
    wrapper.append(container);
    return editor;
  }

  const leftHost = pane(labels.before || "Before");
  const rightHost = pane(labels.after || "After");
  parent.append(wrapper);
  const left = createReadOnlyCodeReader({
    parent: leftHost,
    content: parsed.leftText,
    fileName,
    lineWrapping,
    lineNumberValues: parsed.leftLineNumbers,
    lineClasses: parsed.leftLineClasses,
  });
  const right = createReadOnlyCodeReader({
    parent: rightHost,
    content: parsed.rightText,
    fileName,
    lineWrapping,
    lineNumberValues: parsed.rightLineNumbers,
    lineClasses: parsed.rightLineClasses,
  });
  const leftScroll = left.scrollElement();
  const rightScroll = right.scrollElement();
  let syncing = false;
  function syncScroll(source, target) {
    if (syncing) return;
    syncing = true;
    const sourceRange = Math.max(1, source.scrollHeight - source.clientHeight);
    const targetRange = Math.max(0, target.scrollHeight - target.clientHeight);
    target.scrollTop = (source.scrollTop / sourceRange) * targetRange;
    target.scrollLeft = source.scrollLeft;
    queueMicrotask(() => { syncing = false; });
  }
  const syncLeft = () => syncScroll(leftScroll, rightScroll);
  const syncRight = () => syncScroll(rightScroll, leftScroll);
  leftScroll.addEventListener("scroll", syncLeft, { passive: true });
  rightScroll.addEventListener("scroll", syncRight, { passive: true });
  const navigator = createChangeNavigator([left, right], parsed.changeLines);

  return {
    ...navigator,
    destroy() {
      leftScroll.removeEventListener("scroll", syncLeft);
      rightScroll.removeEventListener("scroll", syncRight);
      left.destroy();
      right.destroy();
      wrapper.remove();
    },
    setLineWrapping(enabled) {
      left.setLineWrapping(enabled);
      right.setLineWrapping(enabled);
    },
  };
}
