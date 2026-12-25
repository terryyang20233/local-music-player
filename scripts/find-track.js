// 按歌名 / 歌手查曲库里的实际文件名（读 data/library-cache.json，需先启动过一次服务端扫描曲库）
// 用法：npm run find -- 告五人      不带关键词则列出全部，按文件大小降序
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheFile = path.join(root, "data", "library-cache.json");
if (!fs.existsSync(cacheFile)) {
  console.error("找不到 data/library-cache.json，请先运行一次 npm run dev / npm start 让它扫描曲库。");
  process.exit(1);
}

const query = process.argv.slice(2).join(" ").toLowerCase();
const { entries } = JSON.parse(fs.readFileSync(cacheFile, "utf8"));

const rows = entries
  .filter(([file]) => fs.existsSync(file))
  .map(([file, e]) => {
    const name = path.basename(file);
    const title = e.meta?.title || path.basename(name, path.extname(name));
    const artist = e.meta?.artist || "";
    return { file, name, title, artist, size: e.size, meta: e.meta || {} };
  })
  .filter((r) => !query || `${r.title} ${r.artist} ${r.name}`.toLowerCase().includes(query))
  .sort((a, b) => b.size - a.size);

for (const r of rows) {
  const mb = `${(r.size / 1048576).toFixed(0)}MB`.padStart(6);
  const fmt = r.meta.sampleRate ? `${r.meta.bitsPerSample}bit/${r.meta.sampleRate / 1000}k` : "";
  console.log(`${mb}  ${fmt.padEnd(12)}  ${r.title}${r.artist ? " - " + r.artist : ""}`);
  console.log(`        ${r.file}`);
}
const total = rows.reduce((s, r) => s + r.size, 0);
console.log(`\n共 ${rows.length} 首，${(total / 1073741824).toFixed(2)} GB`);
