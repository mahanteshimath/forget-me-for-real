// Installs extensions/openlineage-to-lineage into relate (`relate extension install`).
// relate 1.6.0 spawns the manifest's executable directly, which works for the .ts on macOS/Linux (shebang) but not on
// Windows. There we install a temp copy whose executable is a .cmd that is also valid JavaScript (the .ts, types stripped).
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const NAME = "openlineage-to-lineage";
let from = join("extensions", NAME);
if (process.platform === "win32") {
  const dir = mkdtempSync(join(tmpdir(), `${NAME}-`));
  const js = stripTypeScriptTypes(readFileSync(join(from, `${NAME}.ts`), "utf8")).replace(/^#!.*\n/, "");
  // cmd.exe runs the second line; node sees `0 < 0;` and then the script.
  writeFileSync(join(dir, `${NAME}.cmd`), `0</* :\r\n@node "%~f0" %* & exit /b\r\n*/0;\n${js}`);
  const manifest = JSON.parse(readFileSync(join(from, "extension.json"), "utf8"));
  writeFileSync(join(dir, "extension.json"), JSON.stringify({ ...manifest, executable: `${NAME}.cmd` }, null, 2));
  copyFileSync(join(from, "README.md"), join(dir, "README.md"));
  from = dir;
}
execFileSync("relate", ["extension", "check", from], { stdio: "inherit", shell: process.platform === "win32" });
execFileSync("relate", ["extension", "install", NAME, "--from", from], { stdio: "inherit", shell: process.platform === "win32" });
if (from !== join("extensions", NAME)) rmSync(from, { recursive: true, force: true }); // install copied it
