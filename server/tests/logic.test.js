import test from "node:test";
import assert from "node:assert/strict";
import { allowedFor } from "../utils/applicationStateMachine.js";
import { STAGE_TRANSITIONS, APPLICATION_STAGES } from "../utils/constants.js";
import { skillBreakdown } from "../utils/matchScore.js";
import { computeCompletion } from "../utils/profileCompletion.js";
import { normalizeSkills } from "../utils/skills.js";
import { csvCell, toCsv } from "../utils/csv.js";
import { sanitizeInput } from "../middlewares/sanitize.js";

test("recruiters get only forward moves, plus rejection", () => {
  assert.deepEqual(allowedFor("applied", "recruiter"), ["shortlisted", "rejected"]);
  assert.deepEqual(allowedFor("shortlisted", "recruiter"), ["interview", "rejected"]);
  assert.deepEqual(allowedFor("interview", "recruiter"), ["offered", "rejected"]);
  assert.deepEqual(allowedFor("offered", "recruiter"), ["rejected"]);
});

test("recruiters cannot skip stages", () => {
  assert.ok(!allowedFor("applied", "recruiter").includes("interview"));
  assert.ok(!allowedFor("applied", "recruiter").includes("offered"));
  assert.ok(!allowedFor("shortlisted", "recruiter").includes("offered"));
});

test("recruiters can never withdraw, accept or decline for the candidate", () => {
  for (const stage of APPLICATION_STAGES) {
    const moves = allowedFor(stage, "recruiter");
    for (const forbidden of ["withdrawn", "hired", "declined"]) {
      assert.ok(!moves.includes(forbidden), `${stage} -> ${forbidden}`);
    }
  }
});

test("candidates can withdraw until they receive an offer", () => {
  for (const stage of ["applied", "shortlisted", "interview"]) {
    assert.deepEqual(allowedFor(stage, "candidate"), ["withdrawn"], stage);
  }
});

test("candidates answer an offer by accepting or declining", () => {
  assert.deepEqual(allowedFor("offered", "candidate"), ["hired", "declined"]);
});

test("hired, rejected, withdrawn and declined are final for everyone", () => {
  for (const stage of ["hired", "rejected", "withdrawn", "declined"]) {
    assert.deepEqual(allowedFor(stage, "recruiter"), [], stage);
    assert.deepEqual(allowedFor(stage, "candidate"), [], stage);
  }
});

test("transitions only point to known stages and never go backwards", () => {
  for (const [from, targets] of Object.entries(STAGE_TRANSITIONS)) {
    for (const to of targets) {
      assert.ok(APPLICATION_STAGES.includes(to), `${from} -> ${to} is not a stage`);
      assert.notEqual(to, from, `${from} points to itself`);
      assert.notEqual(to, "applied", `${from} goes back to applied`);
    }
  }
});

test("match score: full match is 100", () => {
  const r = skillBreakdown(["react", "node.js"], ["react", "node.js"]);
  assert.equal(r.score, 100);
  assert.deepEqual(r.missing, []);
});

test("match score: partial match is rounded and lists matched and missing skills", () => {
  const r = skillBreakdown(["react", "node.js", "mongodb"], ["node.js", "mongodb", "express"]);
  assert.equal(r.score, 67);
  assert.deepEqual(r.matched, ["node.js", "mongodb"]);
  assert.deepEqual(r.missing, ["express"]);
});

test("match score: a job with no listed skills is not applicable (null)", () => {
  assert.equal(skillBreakdown(["react"], []).score, null);
});

test("match score: a candidate with no skills scores 0", () => {
  assert.equal(skillBreakdown([], ["react"]).score, 0);
  assert.equal(skillBreakdown(undefined, ["react"]).score, 0);
});

test("skills are normalized to one canonical spelling", () => {
  assert.deepEqual(normalizeSkills(["NodeJS", "node", "Node.js", "ReactJS", " k8s ", "JS"]), [
    "node.js", "react", "kubernetes", "javascript",
  ]);
});

test("invalid skill values are ignored", () => {
  assert.deepEqual(normalizeSkills([null, undefined, "", "  ", "ReactJS"]), ["react"]);
});

test("profile completion: an empty profile is 0", () => {
  assert.equal(computeCompletion({}), 0);
});

test("profile completion: a complete profile is 100", () => {
  const profile = {
    headline: "MERN developer",
    summary: "Builds full stack apps with React, Node.js and MongoDB.",
    location: "Pune",
    skills: ["react", "node.js", "mongodb"],
    education: [{ institution: "Example University" }],
    experience: [{ company: "Acme", title: "Intern" }],
    resumes: [{ key: "resumes/x.pdf" }],
    links: { github: "https://github.com/x" },
    expectedCtc: 6,
  };
  assert.equal(computeCompletion(profile), 100);
});

test("profile completion: sections add up (headline 10 + three skills 20)", () => {
  assert.equal(computeCompletion({ headline: "Dev", skills: ["a", "b", "c"] }), 30);
});

test("csv: cells that start like a formula are neutralised", () => {
  assert.equal(csvCell("=1+1"), "'=1+1");
  assert.equal(csvCell("+91 98765"), "'+91 98765");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  assert.equal(csvCell("  =1+1"), "'  =1+1");
  assert.equal(csvCell("\t@SUM(A1)"), "'\t@SUM(A1)");
  assert.equal(csvCell("-2+3"), "'-2+3");
  assert.equal(csvCell(-5), "-5"); 
});

test("csv: commas, quotes and line breaks are quoted correctly", () => {
  assert.equal(csvCell('say "hi", ok'), '"say ""hi"", ok"');
  assert.equal(csvCell("a\nb"), '"a\nb"');
});

test("csv: empty values, zero, lists and dates", () => {
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
  assert.equal(csvCell(0), "0");
  assert.equal(csvCell(["react", "node.js"]), "react; node.js");
  assert.equal(csvCell(new Date("2026-01-02T03:04:05.000Z")), "2026-01-02T03:04:05.000Z");
});

test("csv: rows are joined with CRLF", () => {
  assert.equal(toCsv(["a", "b"], [[1, "x,y"], [null, "z"]]), 'a,b\r\n1,"x,y"\r\n,z');
});

// ---------- private file storage: signed download links ----------
process.env.OTP_SECRET ||= "t".repeat(48); // the links are signed with this secret
const storage = await import("../utils/storage.js");

const queryOf = (url) => Object.fromEntries(new URL(url, "http://x").searchParams);

test("storage: a signed link opens the file it was made for", () => {
  const url = storage.signedDownloadUrl("resumes/abc/file.pdf");
  assert.ok(url.startsWith("/api/files/download?"));
  assert.equal(storage.verifyDownloadToken(queryOf(url)), "resumes/abc/file.pdf");
});

test("storage: a changed signature, key or expiry is refused", () => {
  const q = queryOf(storage.signedDownloadUrl("resumes/abc/file.pdf"));
  assert.equal(storage.verifyDownloadToken({ ...q, s: `${q.s.slice(0, -1)}${q.s.endsWith("A") ? "B" : "A"}` }), null);
  assert.equal(storage.verifyDownloadToken({ ...q, k: Buffer.from("resumes/other/file.pdf").toString("base64url") }), null);
  assert.equal(storage.verifyDownloadToken({ ...q, e: String(Number(q.e) + 1) }), null);
});

test("storage: an expired link is refused even with a correct signature", () => {
  const realNow = Date.now;
  const q = queryOf(storage.signedDownloadUrl("resumes/abc/file.pdf"));
  Date.now = () => realNow() + (storage.SIGNED_URL_TTL_SECONDS + 5) * 1000;
  try {
    assert.equal(storage.verifyDownloadToken(q), null);
  } finally {
    Date.now = realNow;
  }
});

test("storage: missing or malformed link values are refused", () => {
  assert.equal(storage.verifyDownloadToken(), null);
  assert.equal(storage.verifyDownloadToken({}), null);
  assert.equal(storage.verifyDownloadToken({ k: ["a"], e: "1", s: "x" }), null);
  assert.equal(storage.verifyDownloadToken({ k: "a", e: "abc", s: "x" }), null);
});

test("storage: MongoDB is the default and Cloudinary is opt-in", () => {
  const before = process.env.STORAGE_PROVIDER;
  try {
    delete process.env.STORAGE_PROVIDER;
    assert.equal(storage.storageProvider(), "mongo");
    process.env.STORAGE_PROVIDER = "cloudinary";
    assert.equal(storage.storageProvider(), "cloudinary");
    process.env.STORAGE_PROVIDER = "something-else";
    assert.equal(storage.storageProvider(), "mongo");
  } finally {
    if (before === undefined) delete process.env.STORAGE_PROVIDER;
    else process.env.STORAGE_PROVIDER = before;
  }
});

// ---------- error handler: no internal wording reaches the client ----------
const { errorHandler } = await import("../middlewares/errorHandler.js");
const { default: ApiError } = await import("../utils/ApiError.js");

const run = (err) => {
  const out = {};
  const res = { headersSent: false, status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  const realError = console.error;
  console.error = () => {};
  try {
    errorHandler(err, {}, res, () => {});
  } finally {
    console.error = realError;
  }
  return out;
};

test("errors: our own messages pass through, with their code", () => {
  const out = run(new ApiError(403, "Your account has been blocked", "ACCOUNT_BLOCKED"));
  assert.equal(out.status, 403);
  assert.equal(out.body.message, "Your account has been blocked");
  assert.equal(out.body.code, "ACCOUNT_BLOCKED");
});

test("errors: parser errors get a fixed message instead of internal wording", () => {
  const parse = run(Object.assign(new Error("Unexpected token } in JSON at position 5"), { type: "entity.parse.failed", statusCode: 400 }));
  assert.equal(parse.status, 400);
  assert.equal(parse.body.message, "The request body is not valid JSON");
  const big = run(Object.assign(new Error("request entity too large"), { type: "entity.too.large", statusCode: 413 }));
  assert.equal(big.status, 413);
  assert.equal(big.body.message, "The request body is too large");
  const other = run(Object.assign(new Error("some internal parser detail"), { statusCode: 415 }));
  assert.equal(other.body.message, "Unsupported content type");
});

test("errors: a server error never shows its message", () => {
  const out = run(new Error("connection string mongodb://user:secret@host failed"));
  assert.equal(out.status, 500);
  assert.equal(out.body.message, "Internal server error");
});



const runSanitizer = (query) => {
  let error;
  let called = false;
  sanitizeInput({ query, body: {}, params: {} }, {}, (err) => {
    called = true;
    error = err;
  });
  return { called, error };
};

test("sanitizer rejects unsafe query parameter keys", () => {
  for (const query of [
    JSON.parse('{"$where":"true"}'),
    JSON.parse('{"profile.name":"x"}'),
    JSON.parse('{"constructor":"x"}'),
    JSON.parse('{"filter":{"$where":"true"}}'),
  ]) {
    const { error } = runSanitizer(query);
    assert.equal(error?.statusCode, 400);
  }
});

test("sanitizer allows ordinary query parameters", () => {
  const { called, error } = runSanitizer({ q: "developer", page: "1" });
  assert.equal(called, true);
  assert.equal(error, undefined);
});


test("profile completion: missing profile input safely returns zero", () => {
  assert.equal(computeCompletion(null), 0);
  assert.equal(computeCompletion(undefined), 0);
});


test("skills: missing or non-array input safely returns an empty list", () => {
  assert.deepEqual(normalizeSkills(null), []);
  assert.deepEqual(normalizeSkills("ReactJS"), []);
});


test("sanitizer: accepts query objects at the maximum supported depth", () => {
  const query = {};
  let current = query;
  for (let i = 0; i < 10; i++) current = current.child = {};
  const { called, error } = runSanitizer(query);
  assert.equal(called, true);
  assert.equal(error, undefined);
});

test("sanitizer: rejects query objects beyond the maximum supported depth", () => {
  const query = {};
  let current = query;
  for (let i = 0; i < 11; i++) current = current.child = {};
  const { error } = runSanitizer(query);
  assert.equal(error?.statusCode, 400);
});
