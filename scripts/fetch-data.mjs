// Downloads the pinned public datasets into data/raw (gitignored).
import { mkdir, writeFile, access } from "node:fs/promises";

const HPO = "https://github.com/obophenotype/human-phenotype-ontology/releases/download/v2026-09-01";
const FILES = {
  "hp.obo": `${HPO}/hp.obo`,
  "phenotype.hpoa": `${HPO}/phenotype.hpoa`,
  "genes_to_disease.txt": `${HPO}/genes_to_disease.txt`,
  "all_phenopackets.zip": "https://github.com/monarch-initiative/phenopacket-store/releases/download/0.1.27/all_phenopackets.zip",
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
