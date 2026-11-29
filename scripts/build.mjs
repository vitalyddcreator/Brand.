import { mkdir, cp, copyFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
const require = createRequire(import.meta.url);
await mkdir("dist/vendor", { recursive: true });
await cp("web", "dist", { recursive: true });
await copyFile("assets/avatar.jpg", "dist/avatar.jpg");
for (const [lib, file, target] of [
  ["pptxgenjs", "pptxgen.bundle.js", "pptx.js"],
  ["jszip", "jszip.min.js", "zip.js"],
  ["pdf-lib", "pdf-lib.min.js", "pdf.js"],
]) {
  const dist = path.resolve(
    path.dirname(require.resolve(lib)),
    lib === "pptxgenjs" ? "." : "../dist",
  );
  await copyFile(path.join(dist, file), "dist/vendor/" + target);
}
