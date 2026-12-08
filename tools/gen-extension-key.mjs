import { generateKeyPairSync, createHash } from "node:crypto";
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const privateDir = "D:\\dev\\private-backup\\Video-DNL";
const privatePath = resolve(privateDir, "extension-key.pem");
const publicPath = resolve(root, "extension", "public-key.txt");

if (existsSync(privatePath)) {
  console.error(`Key already exists: ${privatePath}`);
  process.exit(1);
}

const { publicKey, privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "der" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const base64 = publicKey.toString("base64");
const hash = createHash("sha256").update(publicKey).digest("hex").slice(0, 32);
const extensionId = [...hash]
  .map((ch) => String.fromCharCode(97 + parseInt(ch, 16)))
  .join("");

mkdirSync(privateDir, { recursive: true });
mkdirSync(dirname(publicPath), { recursive: true });
writeFileSync(privatePath, privateKey, { mode: 0o600 });
writeFileSync(publicPath, base64 + "\n");

console.log(`Extension ID: ${extensionId}`);
console.log(`Public key:   ${publicPath}`);
console.log(`Private key:  ${privatePath}`);
