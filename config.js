const fs = require("node:fs");
const path = require("node:path");
const env = path.join(__dirname, ".env");
if (fs.existsSync(env) && process.env.NODE_ENV !== "test") process.loadEnvFile(env);

const { JWT_SECRET, CODE_SECRET, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD_HASH, SUPER_ADMIN_TOTP_SECRET } = process.env;
if (!JWT_SECRET || JWT_SECRET.length < 32 || !CODE_SECRET || CODE_SECRET.length < 32 || CODE_SECRET === JWT_SECRET) {
  throw new Error("Configure independent JWT_SECRET and CODE_SECRET keys. See MULTI-SCHOOL.md for setup.");
}
module.exports = {
  jwtSecret: JWT_SECRET, codeSecret: CODE_SECRET,
  ownerEmail: SUPER_ADMIN_EMAIL?.trim().toLowerCase(),
  ownerHash: SUPER_ADMIN_PASSWORD_HASH, ownerKey: SUPER_ADMIN_TOTP_SECRET,
};
