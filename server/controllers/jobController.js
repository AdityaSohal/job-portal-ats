import Job from "../models/Job.js";
import Application from "../models/Application.js";
import SavedJob from "../models/SavedJob.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { normalizeSkills } from "../utils/skills.js";
import { recomputeForJob } from "../utils/matchRecompute.js";

const FIELDS = [
  "title", "description", "skills", "location", "workMode", "employmentType",
  "minExp", "maxExp", "ctcRange", "openings", "deadline",
];
const REVIEW_PATHS = [
  "title", "description", "location", "workMode", "employmentType", "skills",
  "minExp", "maxExp", "ctcRange.min", "ctcRange.max",
];

const pickFields = (body) => {
  const data = {};
  for (const key of FIELDS) if (body[key] !== undefined) data[key] = body[key];
  if (data.skills) data.skills = normalizeSkills(data.skills, 20);
  return data;
};

// ctcRange is merged field by field: sending only "min" must not erase "max"
const applyFields = (job, body) => {
  const { ctcRange, ...rest } = pickFields(body);
  job.set(rest);
  if (ctcRange && typeof ctcRange === "object") {
    for (const k of ["min", "max"]) if (ctcRange[k] !== undefined) job.set(`ctcRange.${k}`, ctcRange[k]);
  }
};

const checkRanges = (job) => {
  if (job.openings != null && job.openings < (job.hiredCount || 0)) {
    throw new ApiError(400, `Openings can't be lower than the ${job.hiredCount} candidate(s) already hired`);
  }
  if (job.maxExp != null && job.minExp > job.maxExp) {
    throw new ApiError(400, "Minimum experience cannot exceed maximum experience");
  }
  const { min, max } = job.ctcRange || {};
  if (min != null && max != null && min > max) {
    throw new ApiError(400, "Minimum CTC cannot exceed maximum CTC");
  }
  if ((job.isNew || job.isModified("deadline")) && job.deadline && job.deadline <= new Date()) {
    throw new ApiError(400, "Deadline must be in the future");
  }
};

export const createJob = asyncHandler(async (req, res) => {
  const job = new Job({
    ...pickFields(req.body),
    recruiterId: req.user._id,
    companyId: req.user.companyId,
    // status defaults to "pending": an admin must approve it
  });
  checkRanges(job);
  await job.save();
  res.status(201).json({ job });
});

export const listMyJobs = asyncHandler(async (req, res) => {
  const page = Math.max(parseInt(req.query.page) || 1, 1);
  const limit = Math.min(parseInt(req.query.limit) || 10, 50);

  const filter = { recruiterId: req.user._id };
  if (req.query.status) filter.status = req.query.status;

  const [jobs, total] = await Promise.all([
    Job.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Job.countDocuments(filter),
  ]);

  const counts = await Application.aggregate([
    { $match: { jobId: { $in: jobs.map((j) => j._id) } } },
    { $group: { _id: "$jobId", count: { $sum: 1 } } },
  ]);
  const countMap = new Map(counts.map((c) => [c._id.toString(), c.count]));
  const items = jobs.map((j) => ({ ...j, applicantCount: countMap.get(j._id.toString()) || 0 }));

  res.json({ items, page, limit, total, pages: Math.ceil(total / limit) });
});

export const getMyJob = asyncHandler(async (req, res) => {
  const job = await Job.findOne({ _id: req.params.id, recruiterId: req.user._id });
  if (!job) throw new ApiError(404, "Job not found");
  res.json({ job });
});

export const updateJob = asyncHandler(async (req, res) => {
  const job = await Job.findOne({ _id: req.params.id, recruiterId: req.user._id });
  if (!job) throw new ApiError(404, "Job not found");

  if (["closed", "expired", "suspended"].includes(job.status)) {
    throw new ApiError(409, `A ${job.status} job cannot be edited`);
  }

  applyFields(job, req.body);
  checkRanges(job);

  if (job.status === "rejected" && !job.isModified()) {
    throw new ApiError(400, "Make changes before resubmitting a rejected job");
  }

  const skillsChanged = job.isModified("skills");
  const needsReview = REVIEW_PATHS.some((path) => job.isModified(path));

  if (job.status === "rejected" || (job.status === "active" && needsReview)) {
    job.status = "pending";
    job.rejectionReason = undefined;
  }

  await job.save();
  if (skillsChanged) await recomputeForJob(job._id, job.skills);

  res.json({ job });
});

export const closeJob = asyncHandler(async (req, res) => {
  const job = await Job.findOneAndUpdate(
    { _id: req.params.id, recruiterId: req.user._id, status: { $in: ["pending", "active", "suspended"] } },
    { status: "closed" },
    { returnDocument: "after" }
  );

  if (!job) {
    const exists = await Job.exists({ _id: req.params.id, recruiterId: req.user._id });
    throw new ApiError(exists ? 409 : 404, exists ? "This job cannot be closed" : "Job not found");
  }
  res.json({ job });
});

export const deleteJob = asyncHandler(async (req, res) => {
  const job = await Job.findOne({ _id: req.params.id, recruiterId: req.user._id }).select("_id");
  if (!job) throw new ApiError(404, "Job not found");

  if (await Application.exists({ jobId: job._id })) {
    throw new ApiError(409, "This job has applications. Close it instead of deleting it.");
  }

  await Promise.all([Job.deleteOne({ _id: job._id }), SavedJob.deleteMany({ jobId: job._id })]);
  res.json({ message: "Job deleted" });
});

// Closed and expired jobs can be reopened. The job goes back to an admin, because it is live again.
export const reopenJob = asyncHandler(async (req, res) => {
  const job = await Job.findOne({ _id: req.params.id, recruiterId: req.user._id });
  if (!job) throw new ApiError(404, "Job not found");

  if (!["closed", "expired"].includes(job.status)) {
    throw new ApiError(409, "Only closed or expired jobs can be reopened");
  }
  // A filled job can only be reopened by adding openings
  if (req.body.openings) job.openings = req.body.openings;
  if ((job.hiredCount || 0) >= job.openings) {
    throw new ApiError(409, "All openings are filled. Add more openings to reopen this job.");
  }

  if (req.body.deadline) job.deadline = req.body.deadline;
  if (job.deadline && new Date(job.deadline).getTime() <= Date.now()) {
    throw new ApiError(
      400,
      req.body.deadline ? "The new deadline must be in the future" : "This job's deadline has passed. Choose a new deadline to reopen it."
    );
  }

  job.status = "pending";
  job.rejectionReason = undefined;
  await job.save();
  res.json({ job });
});
