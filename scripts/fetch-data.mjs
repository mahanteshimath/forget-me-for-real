// Optional: downloads the public Synthea CSV sample into data/raw (gitignored).
import { mkdir, writeFile, access } from "node:fs/promises";

const FILES = {
  "synthea_sample_data_csv.zip": "https://synthetichealth.github.io/synthea-sample-data/downloads/latest/synthea_sample_data_csv_latest.zip",
};

await mkdir("data/raw", { recursive: true });
for (const [name, url] of Object.entries(FILES)) {
  const path = `data/raw/${name}`;
  if (await access(path).then(() => true, () => false)) { console.log("have", name); continue; }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
  console.log("got ", name);
}
