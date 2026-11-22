import crypto from "crypto";
import path from "path";
import { v2 as cloudinary } from "cloudinary";
import ResumeFile from "../models/ResumeFile.js";
import ApiError from "./ApiError.js";

// Private file storage for resumes. Two providers behind one interface:
//   STORAGE_PROVIDER=mongo       (default) files live in MongoDB and are served through /api/files/download
//   STORAGE_PROVIDER=cloudinary  files live in Cloudinary as "authenticated" assets
// Nothing is ever public: downloads always go through a short-lived signed link.

export const SIGNED_URL_TTL_SECONDS = 300;

export const storageProvider = () => (process.env.STORAGE_PROVIDER === "cloudinary" ? "cloudinary" : "mongo");

const MIME = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const mimeFor = (key) => MIME[path.extname(key).toLowerCase()] || "application/octet-stream";

// ---------- signed links for the MongoDB provider ----------
const secret = () => {
  if (!process.env.OTP_SECRET) throw new Error("OTP_SECRET is not set");
  return process.env.OTP_SECRET;
};
const sign = (key, exp) =>
  crypto.createHmac("sha256", secret()).update(`file-download:${key}:${exp}`).digest("base64url");

const mongoSignedUrl = (key) => {
  const exp = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS;
  const k = Buffer.from(key, "utf8").toString("base64url");
  return `/api/files/download?k=${k}&e=${exp}&s=${sign(key, exp)}`;
};

// Returns the storage key if the link is genuine and not expired, otherwise null
export const verifyDownloadToken = ({ k, e, s } = {}) => {
  if (typeof k !== "string" || typeof e !== "string" || typeof s !== "string") return null;
  if (!/^\d{1,12}$/.test(e)) return null;
  const exp = Number(e);
  if (exp < Math.floor(Date.now() / 1000)) return null;

  let key;
  try {
    key = Buffer.from(k, "base64url").toString("utf8");
  } catch {
    return null;
  }
  if (!key || key.length > 300) return null;

  const expected = Buffer.from(sign(key, exp));
  const given = Buffer.from(s);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? key : null;
};

export const readStoredFile = (key) => ResumeFile.findOne({ key });

// ---------- Cloudinary provider ----------
const configureCloudinary = () => {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw new Error("Cloudinary environment variables are not set");
  }
  cloudinary.config({ cloud_name: CLOUDINARY_CLOUD_NAME, api_key: CLOUDINARY_API_KEY, api_secret: CLOUDINARY_API_SECRET, secure: true });
};

const cloudinaryUpload = (buffer, key) => {
  configureCloudinary();
  return new Promise((resolve, reject) => {
    cloudinary.uploader
      .upload_stream({ resource_type: "raw", type: "authenticated", public_id: key, overwrite: false }, (err, result) =>
        err ? reject(err) : resolve(result)
      )
      .end(buffer);
  });
};

// ---------- public interface (the rest of the app only uses these) ----------
export const uploadPrivate = async (buffer, key) => {
  try {
    if (storageProvider() === "cloudinary") {
      await cloudinaryUpload(buffer, key);
    } else {
      await ResumeFile.create({ key, data: buffer, mimeType: mimeFor(key), size: buffer.length });
    }
  } catch (err) {
    const code = err?.http_code ? ` (HTTP ${err.http_code})` : "";
    console.error(`File storage failed [${storageProvider()}]${code}:`, err?.message || err);
    if (err?.http_code === 403) {
      console.error(
        "Cloudinary refused the upload with 403. Run `npm run check:cloudinary` to see why, or set STORAGE_PROVIDER=mongo."
      );
    }
    throw new ApiError(502, "File storage failed. Please try again.");
  }
};

export const deletePrivate = async (key) => {
  try {
    if (storageProvider() === "cloudinary") {
      configureCloudinary();
      await cloudinary.uploader.destroy(key, { resource_type: "raw", type: "authenticated", invalidate: true });
    } else {
      await ResumeFile.deleteOne({ key });
    }
  } catch (err) {
    console.error("File delete failed:", err?.message || err); // never block the user on cleanup
  }
};

export const signedDownloadUrl = (key) => {
  if (storageProvider() === "cloudinary") {
    configureCloudinary();
    return cloudinary.utils.private_download_url(key, "", {
      resource_type: "raw",
      type: "authenticated",
      attachment: true,
      expires_at: Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS,
    });
  }
  return mongoSignedUrl(key);
};

// Lets the API answer "file is gone" cleanly instead of handing out a link that leads nowhere
export const fileExists = async (key) => {
  if (storageProvider() === "cloudinary") return true;
  return Boolean(await ResumeFile.exists({ key }));
};
