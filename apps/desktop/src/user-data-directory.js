import fs from "node:fs";
import path from "node:path";

export function prepareDesktopUserDataDirectory(appDataDirectory) {
  const directory = path.join(appDataDirectory, "rCoding Desktop");
  const legacyDirectory = path.join(appDataDirectory, "rCodex Desktop");
  if (!fs.existsSync(legacyDirectory)) return directory;
  if (fs.existsSync(directory)) {
    if (fs.realpathSync(legacyDirectory) === fs.realpathSync(directory)) return directory;
    if (fs.readdirSync(directory).length > 0) {
      throw new Error(`Desktop data migration found conflicting directories: ${legacyDirectory} and ${directory}`);
    }
    fs.rmdirSync(directory);
  }

  try {
    fs.renameSync(legacyDirectory, directory);
  } catch (error) {
    const completedConcurrently = fs.existsSync(directory)
      && (!fs.existsSync(legacyDirectory) || fs.realpathSync(legacyDirectory) === fs.realpathSync(directory));
    if (!completedConcurrently) throw error;
  }
  try {
    fs.symlinkSync(directory, legacyDirectory, process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (error.code !== "EEXIST" || fs.realpathSync(legacyDirectory) !== fs.realpathSync(directory)) throw error;
  }
  return directory;
}
