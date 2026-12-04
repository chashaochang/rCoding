import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const gatewayDirectory = path.resolve(scriptDirectory, "..");

const launchers = [
  {
    architecture: "windows-x64",
    machine: 0x8664,
    path: path.join(
      gatewayDirectory,
      "runtime",
      "windows-x64",
      "rcoding-windows-launcher.exe",
    ),
  },
  {
    architecture: "windows-arm64",
    machine: 0xaa64,
    path: path.join(
      gatewayDirectory,
      "runtime",
      "windows-arm64",
      "rcoding-windows-launcher.exe",
    ),
  },
];

for (const launcher of launchers) {
  const payload = await readFile(launcher.path);
  verifyPortableExecutable(payload, launcher);
  const sha256 = createHash("sha256").update(payload).digest("hex");
  console.log(
    [
      launcher.architecture,
      `${payload.length} bytes`,
      `sha256=${sha256}`,
    ].join(" "),
  );
}

function verifyPortableExecutable(payload, expected) {
  if (
    payload.length < 0x100 ||
    payload[0] !== 0x4d ||
    payload[1] !== 0x5a
  ) {
    throw new Error(
      `${expected.architecture} launcher is not a valid MZ executable.`,
    );
  }

  const peOffset = payload.readUInt32LE(0x3c);
  if (
    peOffset + 24 + 70 > payload.length ||
    payload.toString("ascii", peOffset, peOffset + 4) !== "PE\u0000\u0000"
  ) {
    throw new Error(
      `${expected.architecture} launcher has an invalid PE header.`,
    );
  }

  const machine = payload.readUInt16LE(peOffset + 4);
  if (machine !== expected.machine) {
    throw new Error(
      `${expected.architecture} launcher machine is 0x${machine.toString(16)}.`,
    );
  }

  const optionalHeaderOffset = peOffset + 24;
  const optionalHeaderMagic = payload.readUInt16LE(optionalHeaderOffset);
  if (optionalHeaderMagic !== 0x20b) {
    throw new Error(
      `${expected.architecture} launcher is not PE32+.`,
    );
  }

  const subsystem = payload.readUInt16LE(optionalHeaderOffset + 68);
  if (subsystem !== 2) {
    throw new Error(
      `${expected.architecture} launcher subsystem is ${subsystem}, expected 2 (GUI).`,
    );
  }
}
