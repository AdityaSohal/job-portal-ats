import ApiError from "../utils/ApiError.js";

export const notFound = (req, res) => {
  res.status(404).json({ message: `Route not found: ${req.originalUrl}` });
};

// Errors that did not come from our own ApiError (for example body-parser) get a fixed message,
// so internal parser wording never reaches the client.
const GENERIC = {
  400: "The request could not be understood",
  401: "Not authenticated",
  403: "Forbidden",
  404: "Not found",
  413: "The request is too large",
  415: "Unsupported content type",
  429: "Too many requests",
};

export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  let status = err.statusCode || err.status || 500;
  let message = err.message;

  if (err.code === 11000) {
    status = 409;
    message = "A record with this value already exists";
  } else if (err.name === "CastError") {
    status = 400;
    message = "Invalid ID";
  } else if (err.name === "ValidationError") {
    status = 400;
    message = "Some of the submitted values are invalid";
  } else if (err.name === "MulterError") {
    status = err.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    message = err.code === "LIMIT_FILE_SIZE" ? "File is too large (maximum 2 MB)" : "Invalid file upload";
  } else if (err.type === "entity.parse.failed") {
    status = 400;
    message = "The request body is not valid JSON";
  } else if (err.type === "entity.too.large") {
    status = 413;
    message = "The request body is too large";
  } else if (!(err instanceof ApiError) && status < 500) {
    message = GENERIC[status] || "The request could not be processed";
  }

  if (status >= 500) {
    console.error(err);
    status = 500;
    message = "Internal server error";
  }

  res.status(status).json({ message, ...(err.errorCode && status !== 500 && { code: err.errorCode }) });
};
