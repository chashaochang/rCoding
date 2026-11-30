export interface DirectoryEntry {
  name: string;
  path: string;
  type: "directory" | "file";
  size: number | null;
  modifiedAt: string | null;
}
