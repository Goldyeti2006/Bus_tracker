const jwt = require("jsonwebtoken");
const { rateLimit } = require("express-rate-limit");
const { jwtSecret, ownerEmail, ownerHash, ownerKey } = require("../config");
const db = require("../database/db");

const sign = (data, expiresIn) => jwt.sign(data, jwtSecret, { expiresIn });
const verify = token => jwt.verify(token, jwtSecret, { algorithms: ["HS256"] });
const bearer = req => req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];

function limiter(limit) {
  return rateLimit({
    windowMs: 5 * 60 * 1000, limit, standardHeaders: "draft-7", legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { message: "Too many attempts. Please wait five minutes and try again." },
  });
}

function generateToken(user, institution) {
  const { id, role, version = 0 } = user;
  const viewer = role === "VIEWER" || role === "STUDENT";
  return sign({
    kind: "campus", id, role, version, institutionId: institution.id,
    institutionVersion: institution.version,
    codeVersion: viewer ? institution.codeVersion : undefined,
  }, viewer ? "8h" : "7d");
}

// Apply identical checks to API requests and long-lived Socket.IO connections.
function session(token) {
  const claims = verify(token);
  if (claims.kind !== "campus") return null;
  const institution = db.institution(claims.institutionId);
  if (!institution?.active || claims.institutionVersion !== institution.version) return null;
  if (["VIEWER", "STUDENT"].includes(claims.role) &&
      (!institution.codeHash || claims.codeVersion !== institution.codeVersion)) return null;
  const campus = db.forInstitution(institution.id);
  const user = claims.role === "VIEWER" ? { role: "VIEWER", status: "ACTIVE" } : campus.getUserById(claims.id);
  if (user?.status !== "ACTIVE" || user.role !== claims.role || (user.version || 0) !== claims.version) return null;
  return { user, institution, db: campus, expires: claims.exp };
}

function readSession(token) {
  try { return session(token); } catch { return null; }
}

function requireSession(allowed) {
  return (req, res, next) => {
    const current = readSession(bearer(req));
    if (!current) return res.status(401).json({ message: "Please sign in or enter your institution code again." });
    if (!allowed.includes(current.user.role)) return res.status(403).json({ message: "Access denied." });
    Object.assign(req, current);
    next();
  };
}

function ownerToken(kind) {
  return sign({ kind, email: ownerEmail }, kind === "challenge" ? "3m" : "30m");
}

function ownerOnly(kind) {
  return (req, res, next) => {
    let claims;
    try { claims = verify(bearer(req)); } catch { /* expired or absent */ }
    if (!ownerEmail || !ownerHash || !ownerKey || claims?.kind !== kind || claims.email !== ownerEmail) {
      return res.status(401).json({ message: "Super admin sign-in required." });
    }
    next();
  };
}

module.exports = {
  authenticate: requireSession(["ADMIN", "DRIVER", "STUDENT"]),
  tracking: requireSession(["ADMIN", "DRIVER", "STUDENT", "VIEWER"]),
  viewerOnly: requireSession(["VIEWER"]),
  generateToken, readSession, bearer, ownerOnly, ownerToken, limiter,
};
