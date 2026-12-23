const express = require("express");
const bcrypt = require("bcryptjs");
const { TOTP } = require("otpauth");
const db = require("../database/db");
const { ownerEmail, ownerHash, ownerKey } = require("../config");
const { authenticate, tracking, generateToken, ownerOnly, ownerToken, limiter } = require("../middleware/auth");
const { adminOnly } = require("../middleware/roleCheck");
const router = express.Router();

function settings({ id, name, type, latitude, longitude, active, codeHash }) {
  return { id, name, type, latitude, longitude, active, hasCode: Boolean(codeHash) };
}

router.get("/institutions", (req, res) => {
  const institutions = db.data.institutions.filter(i => i.active && i.codeHash)
    .map(({ id, name, type }) => ({ id, name, type }));
  res.json({ institutions });
});

router.post("/institutions/verify", limiter(12), (req, res) => {
  const institution = db.institution(req.body?.institutionId);
  if (!db.matchesCode(institution, req.body?.code)) {
    return res.status(401).json({ message: "Check the institution and code, then try again." });
  }
  res.json({ token: generateToken({ role: "VIEWER" }, institution), institution: settings(institution) });
});

router.get("/institution", tracking, (req, res) => res.json({ institution: settings(req.institution) }));

function saveSettings(req, res, current, owner) {
  const { name, type, code, latitude, longitude, active } = req.body || {};
  const fields = {};
  if (owner) {
    if (typeof name !== "string" || !name.trim() || !["School", "College"].includes(type) ||
        (active !== undefined && typeof active !== "boolean")) {
      return res.status(400).json({ message: "Enter a name and choose School or College." });
    }
    fields.name = name.trim();
    fields.type = type;
    if (active !== undefined) fields.active = active;
    if (db.data.institutions.some(i => i.id !== current?.id && i.name.toLowerCase() === fields.name.toLowerCase())) {
      return res.status(409).json({ message: "Choose a distinct name, for example by including the town." });
    }
  }
  if (!current || latitude !== undefined || longitude !== undefined) {
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
        !Number.isFinite(longitude) || Math.abs(longitude) > 180) {
      return res.status(400).json({ message: "Enter valid campus latitude and longitude." });
    }
    Object.assign(fields, { latitude, longitude });
  }
  if ((!current || code !== undefined) && (typeof code !== "string" || !code.trim() || /[\r\n]/.test(code))) {
    return res.status(400).json({ message: "Enter a nonblank, single-line code." });
  }
  const result = db.saveInstitution(current, fields, code);
  if (!result) return res.status(409).json({ message: "That code is already in use. Choose a different code." });
  res.status(current ? 200 : 201).json({ institution: settings(result) });
}

router.put("/institution", authenticate, adminOnly, (req, res) => saveSettings(req, res, req.institution, false));

router.post("/super/login", limiter(8), (req, res) => {
  if (!ownerEmail || !ownerHash || !ownerKey) {
    return res.status(503).json({ message: "Super admin setup is incomplete." });
  }
  const { email, password } = req.body || {};
  if (typeof email !== "string" || typeof password !== "string" || email.trim().toLowerCase() !== ownerEmail ||
      !bcrypt.compareSync(password, ownerHash)) {
    return res.status(401).json({ message: "Check your email and password." });
  }
  res.json({ challenge: ownerToken("challenge") });
});

router.post("/super/verify", limiter(6), ownerOnly("challenge"), (req, res) => {
  const token = req.body?.otp;
  const totp = new TOTP({ secret: ownerKey });
  const timestamp = Date.now();
  const delta = typeof token === "string" && /^\d{6}$/.test(token) ?
    totp.validate({ token, timestamp, window: 1 }) : null;
  if (delta === null || !db.consumeTimeStep(Math.floor(timestamp / 30000) + delta)) {
    return res.status(401).json({ message: "Invalid or already used code. Try the next authenticator code." });
  }
  res.json({ token: ownerToken("owner") });
});

router.use("/super", ownerOnly("owner"));
router.get("/super/overview", (req, res) => {
  res.json({ institutions: db.data.institutions.map(settings), admins: db.admins() });
});
router.post("/super/institutions", (req, res) => saveSettings(req, res, null, true));
router.put("/super/institutions/:id", (req, res) => {
  const institution = db.institution(Number(req.params.id));
  if (!institution) return res.sendStatus(404);
  saveSettings(req, res, institution, true);
});

function saveAdmin(req, res) {
  const { name, email, password, institutionId, status = "ACTIVE" } = req.body || {};
  if (!db.institution(institutionId) || typeof name !== "string" || !name.trim() ||
      typeof email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
      !["ACTIVE", "DISABLED"].includes(status)) {
    return res.status(400).json({ message: "Enter a name, email and institution." });
  }
  if ((!req.admin || password !== undefined) &&
      (typeof password !== "string" || password.length < 12 || Buffer.byteLength(password) > 72)) {
    return res.status(400).json({ message: "Use at least 12 characters and no more than 72 bytes for the password." });
  }
  if (db.emailTaken(email, req.admin?.id)) return res.status(409).json({ message: "Email unavailable." });
  const fields = { name: name.trim(), email: email.trim().toLowerCase(), status, institutionId };
  if (password) fields.password = password;
  const campus = db.forInstitution(req.admin?.institutionId || institutionId);
  if (req.admin) {
    res.json({ admin: campus.updateUser(req.admin.id, fields) });
  } else {
    const id = campus.createUser({ ...fields, role: "ADMIN" });
    res.status(201).json({ admin: campus.getUserById(id) });
  }
}

router.post("/super/admins", saveAdmin);
router.use("/super/admins/:id", (req, res, next) => {
  req.admin = db.admins().find(a => a.id === Number(req.params.id));
  if (!req.admin) return res.status(404).json({ message: "Admin not found." });
  next();
});
router.put("/super/admins/:id", saveAdmin);
router.delete("/super/admins/:id", (req, res) => {
  db.forInstitution(req.admin.institutionId).deleteUser(req.admin.id);
  res.json({ message: "Administrator removed." });
});
module.exports = router;
