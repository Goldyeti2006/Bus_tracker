// Run privately on your own machine. Never send this output to the browser.
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const bcrypt = require("bcryptjs");
const { Secret } = require("otpauth");

const email = process.argv[2]?.trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email || "")) {
  console.error("Usage: npm run setup -- you@example.org");
  process.exit(1);
}
if (fs.existsSync(".env")) {
  console.error("Found .env. Setup will never overwrite existing secrets. See MULTI-SCHOOL.md.");
  process.exit(1);
}
const password = randomBytes(20).toString("base64url");
const secret = new Secret({ size: 20 }).base32;
const settings = {
  JWT_SECRET: randomBytes(32).toString("hex"),
  CODE_SECRET: randomBytes(32).toString("hex"),
  SUPER_ADMIN_EMAIL: email,
  SUPER_ADMIN_PASSWORD_HASH: bcrypt.hashSync(password, 12),
  SUPER_ADMIN_TOTP_SECRET: secret,
};
fs.writeFileSync(".env", Object.entries(settings).map(([k,v]) => k + "=" + v + "\n").join(""),
  { flag: "wx", mode: 0o600 });
console.log("Save these privately now. The password will not be displayed again.");
console.log("Super admin:", email, "\nPassword:", password);
console.log("Authenticator manual setup key (time based, SHA1, 6 digits, 30 s):", secret);
