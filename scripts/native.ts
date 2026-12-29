/**
 * Compiles crates/imaging (Rust) into packages/imaging/src/native/imaging.wasm, which all apps load. That file is part of
 * the repository: only who changes the Rust needs its tools (https://rustup.rs, the version is in crates/rust-toolchain.toml).
 *
 *   node scripts/native.ts            builds it
 *   node scripts/native.ts --check    fails when the file is not what the sources give
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { gzipSync } from "node:zlib";

const root = join(import.meta.dirname, "..");
const crates = join(root, "crates");
const file = join(root, "packages/imaging/src/native/imaging.wasm");
const target = "wasm32-unknown-unknown";

const env = { ...process.env, PATH: [process.env["PATH"], join(homedir(), ".cargo/bin")].join(delimiter) };
const { status, error } = spawnSync("cargo", ["build", "--release", "--locked", "--package", "freedomscan-imaging", "--target", target], { cwd: crates, env, stdio: "inherit" });
if (error) console.error(`cargo: ${error.message} (Rust is missing? https://rustup.rs)`);
if (status !== 0) process.exit(status ?? 1);

const built = readFileSync(join(crates, "target", target, "release/freedomscan_imaging.wasm"));
if (built.includes(homedir())) throw new Error("The file names a folder of this computer.");
const kb = (n: number): string => `${Math.round(n / 1024)} KB`;
const size = `${kb(built.length)}, ${kb(gzipSync(built, { level: 9 }).length)} compressed`;
if (!process.argv.includes("--check")) {
  writeFileSync(file, built);
  console.log(`imaging.wasm: ${size}`);
} else if (built.equals(readFileSync(file))) console.log(`imaging.wasm is up to date (${size})`);
else {
  console.error("imaging.wasm is not what crates/imaging gives: run node scripts/native.ts");
  process.exit(1);
}
