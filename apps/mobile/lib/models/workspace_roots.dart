import '../constants/default_paths.dart';

class WorkspaceRootsModel {
  const WorkspaceRootsModel({required this.roots, required this.defaultRoot});

  final List<String> roots;
  final String defaultRoot;

  factory WorkspaceRootsModel.fromJson(Map<String, dynamic> json) {
    final roots = ((json['roots'] as List?) ?? const [])
        .map((item) => item.toString().trim())
        .where((item) => item.isNotEmpty)
        .toList(growable: false);
    final rawDefaultRoot = json['defaultRoot']?.toString().trim() ?? '';
    final defaultRoot = rawDefaultRoot.isNotEmpty
        ? rawDefaultRoot
        : roots.isNotEmpty
        ? roots.first
        : defaultWorkspacePath;

    return WorkspaceRootsModel(roots: roots, defaultRoot: defaultRoot);
  }

  factory WorkspaceRootsModel.fallback() {
    return const WorkspaceRootsModel(
      roots: [defaultWorkspacePath],
      defaultRoot: defaultWorkspacePath,
    );
  }

  factory WorkspaceRootsModel.fromRoots(List<String> roots) {
    return WorkspaceRootsModel.fromJson({'roots': roots});
  }
}
