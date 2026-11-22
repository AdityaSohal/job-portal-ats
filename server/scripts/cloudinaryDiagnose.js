// Finds out WHY Cloudinary refuses uploads. Run:  npm run check:cloudinary
// The Cloudinary library throws away the explanation that comes with a 403, so this script
// talks to Cloudinary directly and prints the real answer for each kind of upload.
import "../loadEnv.js";
import { v2 as cloudinary } from "cloudinary";

const cloud = process.env.CLOUDINARY_CLOUD_NAME;
const key = process.env.CLOUDINARY_API_KEY;
const secret = process.env.CLOUDINARY_API_SECRET;

if (!cloud || !key || !secret) {
  console.error("Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in server/.env first.");
  process.exit(1);
}
cloudinary.config({ cloud_name: cloud, api_key: key, api_secret: secret, secure: true });

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");

const short = (text) => String(text).replace(/\s+/g, " ").slice(0, 300);

async function ping() {
  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/ping`, {
      headers: { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString("base64")}` },
    });
    console.log(`1. Keys accepted by the Admin API (ping): HTTP ${res.status} ${short(await res.text())}`);
  } catch (err) {
    console.log(`1. Could not reach Cloudinary: ${err.message}`);
  }
}

async function tryUpload(label, { resource, type, content, mime, name }) {
  const timestamp = Math.floor(Date.now() / 1000);
  const public_id = `diagnostics/${Date.now()}-${Math.random().toString(16).slice(2, 8)}${name.endsWith(".pdf") ? ".pdf" : ""}`;
  const signature = cloudinary.utils.api_sign_request({ public_id, timestamp, type }, secret);

  const form = new FormData();
  form.append("file", new Blob([content], { type: mime }), name);
  form.append("api_key", key);
  form.append("timestamp", String(timestamp));
  form.append("signature", signature);
  form.append("public_id", public_id);
  form.append("type", type);

  try {
    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/${resource}/upload`, { method: "POST", body: form });
    const body = await res.text();
    console.log(`${label}: HTTP ${res.status} ${res.ok ? "(worked)" : short(body)}`);
    if (res.ok) {
      await cloudinary.uploader.destroy(public_id, { resource_type: resource, type }).catch(() => {});
    }
    return res.status;
  } catch (err) {
    console.log(`${label}: request failed: ${err.message}`);
    return 0;
  }
}

await ping();
const results = {
  rawAuth: await tryUpload("2. File as 'raw', private   (what the app does)", { resource: "raw", type: "authenticated", content: PDF, mime: "application/pdf", name: "test.pdf" }),
  rawPublic: await tryUpload("3. File as 'raw', public", { resource: "raw", type: "upload", content: PDF, mime: "application/pdf", name: "test.pdf" }),
  imagePublic: await tryUpload("4. Tiny image, public", { resource: "image", type: "upload", content: PNG, mime: "image/png", name: "test.png" }),
};

console.log("\nWhat this means:");
if (results.rawAuth === 200) {
  console.log("- Private raw uploads WORK. Set STORAGE_PROVIDER=cloudinary and uploads will go to Cloudinary.");
} else if (results.imagePublic === 200 || results.rawPublic === 200) {
  console.log("- Some uploads work but private raw files are refused. Your plan or account settings block that kind of upload.");
  console.log("- Simplest fix: keep STORAGE_PROVIDER=mongo (the default). Resumes are stored privately in your database.");
} else {
  console.log("- Every upload is refused, although the keys are accepted. The message above is Cloudinary's own reason.");
  console.log("- Usual causes: the account was created for another Cloudinary product, or it is restricted or disabled.");
  console.log("- Simplest fix: keep STORAGE_PROVIDER=mongo (the default). Nothing else needs to change.");
}
