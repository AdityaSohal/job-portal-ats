import { Router } from "express";
import { query } from "express-validator";
import { validate } from "../middlewares/validate.js";
import { downloadFile } from "../controllers/fileController.js";

const router = Router();

// No login needed: the signed link itself is the permission, and it expires after 5 minutes
router.get(
  "/download",
  [
    query("k").isString().isLength({ min: 1, max: 500 }),
    query("e").isString().matches(/^\d{1,12}$/),
    query("s").isString().isLength({ min: 10, max: 100 }),
  ],
  validate,
  downloadFile
);

export default router;
