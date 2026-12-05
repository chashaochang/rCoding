import fs from "node:fs";
import { promises as fsPromises } from "node:fs";
import path from "node:path";

const SAFE_SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const SAFE_ATTACHMENT_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/;

function assertSafeSessionId(sessionId: string): void {
  if (!SAFE_SESSION_ID_PATTERN.test(sessionId)) {
    throw new Error("invalid_session_id");
  }
}

function assertSafeAttachmentName(storedName: string): void {
  if (
    !SAFE_ATTACHMENT_NAME_PATTERN.test(storedName)
    || storedName === "."
    || storedName === ".."
  ) {
    throw new Error("invalid_attachment_name");
  }
}

function ensureInside(rootPath: string, candidatePath: string): void {
  const relative = path.relative(rootPath, candidatePath);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    return;
  }
  throw new Error("assistant_path_escape");
}

export class AssistantSessionRuntime {
  readonly rootPath: string;

  constructor(rootPath: string) {
    this.rootPath = path.resolve(rootPath);
  }

  workspacePath(sessionId: string): string {
    assertSafeSessionId(sessionId);
    const candidate = path.resolve(this.rootPath, sessionId);
    ensureInside(this.rootPath, candidate);
    this.assertExistingPathChainInsideRoot(candidate);
    return candidate;
  }

  attachmentDirectory(sessionId: string): string {
    return path.join(
      this.workspacePath(sessionId),
      ".rcoding",
      "attachments",
      sessionId,
    );
  }

  async ensureWorkspace(sessionId: string): Promise<string> {
    const workspacePath = this.workspacePath(sessionId);
    await fsPromises.mkdir(workspacePath, { recursive: true, mode: 0o700 });
    await fsPromises.chmod(workspacePath, 0o700);
    return workspacePath;
  }

  async ensureAttachmentDirectory(sessionId: string): Promise<string> {
    await this.ensureWorkspace(sessionId);
    const directory = this.attachmentDirectory(sessionId);
    await fsPromises.mkdir(directory, { recursive: true, mode: 0o700 });
    await fsPromises.chmod(directory, 0o700);
    return directory;
  }

  resolveAttachmentPath(sessionId: string, storedName: string): string {
    assertSafeAttachmentName(storedName);
    let directory = this.attachmentDirectory(sessionId);
    if (!fs.existsSync(path.join(directory, storedName))) {
      const legacyDirectory = path.join(this.workspacePath(sessionId), ".rcodex", "attachments", sessionId);
      if (fs.existsSync(path.join(legacyDirectory, storedName))) {
        directory = legacyDirectory;
      }
    }
    const candidate = path.resolve(directory, storedName);
    ensureInside(directory, candidate);
    this.assertExistingPathChainInsideRoot(directory);

    if (fs.existsSync(candidate)) {
      const stat = fs.lstatSync(candidate);
      if (stat.isSymbolicLink()) {
        throw new Error("assistant_symlink_escape");
      }
      const realCandidate = fs.realpathSync(candidate);
      const realRoot = fs.realpathSync(this.rootPath);
      ensureInside(realRoot, realCandidate);
    }
    return candidate;
  }

  async removeWorkspace(sessionId: string): Promise<void> {
    const workspacePath = this.workspacePath(sessionId);
    ensureInside(this.rootPath, workspacePath);
    await fsPromises.rm(workspacePath, { recursive: true, force: true });
  }

  private assertExistingPathChainInsideRoot(targetDirectory: string): void {
    let current = this.rootPath;
    for (const segment of path.relative(this.rootPath, targetDirectory).split(path.sep)) {
      if (!segment) {
        continue;
      }
      current = path.join(current, segment);
      if (!fs.existsSync(current)) {
        continue;
      }
      if (fs.lstatSync(current).isSymbolicLink()) {
        throw new Error("assistant_symlink_escape");
      }
    }
  }
}
