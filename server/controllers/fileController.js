import path from "path";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { readStoredFile, verifyDownloadToken } from "../utils/storage.js";

// Serves a stored resume to anyone holding a valid, unexpired signed link.
// Only the owner (profile) or the recruiter of the job (applicant) is ever given such a link.
export const downloadFile = asyncHandler(async (req, res) => {
  const key = verifyDownloadToken(req.query);
  if (!key) throw new ApiError(403, "This download link is invalid or has expired");

  const file = await readStoredFile(key);
  if (!file) throw new ApiError(404, "This file is no longer available");

  res.set({
    "Content-Type": file.mimeType,
    "Content-Disposition": `attachment; filename="resume${path.extname(key).toLowerCase()}"`,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.send(file.data);
});
