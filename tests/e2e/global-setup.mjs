import fs from "node:fs";
import path from "node:path";

export default function globalSetup() {
  const dataDir = path.resolve(process.cwd(), "data");
  if (fs.existsSync(dataDir)) {
    for (const file of fs.readdirSync(dataDir)) {
      if (file.startsWith("e2e-")) {
        fs.rmSync(path.join(dataDir, file), { recursive: true, force: true });
      }
    }
  }
}
