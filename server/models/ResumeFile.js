import mongoose from "mongoose";

// Resume files stored inside MongoDB (used when STORAGE_PROVIDER is "mongo", the default).
// A resume is at most 2 MB, so it fits comfortably inside one document.
const resumeFileSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    data: { type: Buffer, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);

export default mongoose.model("ResumeFile", resumeFileSchema);
