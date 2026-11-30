// 固定像素路径，不拼接任务内容；与会话状态标记保持18px网格和硬边缘。
const PATHS = {
  activity: "M2 2h4v4H2zM3 6h2v6H3zM2 12h4v4H2zM8 3h8v2H8zM8 8h6v2H8zM8 13h8v2H8z",
  stop: "M4 4h10v10H4z",
  stopAll: "M2 2h4v4H2zM2 7h4v4H2zM2 12h4v4H2zM9 5h8v8H9z",
  completed: "M2 8h2v2H2zM4 10h2v2H4zM6 12h2v2H6zM8 10h2v2H8zM10 8h2v2h-2zM12 6h2v2h-2zM14 4h2v2h-2z",
};

export function createAgentIcon(document, kind) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 18 18");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.setAttribute("shape-rendering", "crispEdges");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", PATHS[kind]);
  svg.append(path);
  return svg;
}

export function labelAgentIcon(node, label) {
  node.title = label;
  node.setAttribute("aria-label", label);
}
