import assert from "node:assert/strict";
import test from "node:test";
import {
  selectWorkspacePickerRoot,
  selectWorkspacePickerStartPath,
  workspacePathWithinRoot,
} from "./console-assets/console-session-workspace-picker.js";

test("session workspace picker 优先从当前输入的授权目录开始", () => {
  const roots = ["/data", "/home/user/projects"];

  assert.equal(
    selectWorkspacePickerStartPath(
      "/home/user/projects/rcoding",
      roots,
      "/data",
    ),
    "/home/user/projects/rcoding",
  );
  assert.equal(
    selectWorkspacePickerStartPath("/tmp/outside", roots, "/data"),
    "/data",
  );
});

test("session workspace picker 正确处理 Linux 与 Windows 路径边界", () => {
  assert.equal(workspacePathWithinRoot("/data/project", "/data"), true);
  assert.equal(workspacePathWithinRoot("/database/project", "/data"), false);
  assert.equal(
    workspacePathWithinRoot("C:\\Users\\Wei\\Project", "c:\\users\\wei"),
    true,
  );
});

test("session workspace picker 保留目录名中的首尾空格", () => {
  const root = "/extra projects ";
  assert.equal(workspacePathWithinRoot(`${root}/child`, root), true);
  assert.equal(workspacePathWithinRoot("/extra projects/child", root), false);
  assert.equal(selectWorkspacePickerRoot(root, ["/extra projects", root]), root);
  assert.equal(selectWorkspacePickerStartPath(root, [root], root), root);
});

test("session workspace picker 为嵌套授权根选择最长匹配", () => {
  assert.equal(
    selectWorkspacePickerRoot("/data/private/project", ["/data", "/data/private"]),
    "/data/private",
  );
});

