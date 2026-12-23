const express = require("express");
const path = require("node:path");
const http = require("http");
const { initializeSocket, disconnectInvalid } = require("./socket");

const authRoutes = require("./routes/auth");
const busRoutes = require("./routes/buses");
const tripRoutes = require("./routes/trips");
const adminRoutes = require("./routes/admin");
const locationRoutes = require("./routes/location");
const publicRoutes = require("./routes/public");

const app = express();
const server = http.createServer(app);

// Initialize Socket.IO
const io = initializeSocket(server);

// Make io available to route handlers
app.set("io", io);

/* ================= MIDDLEWARE ================= */
if (process.env.TRUST_PROXY_HOPS) app.set("trust proxy", Number(process.env.TRUST_PROXY_HOPS));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve static files from public directory
app.use("/vendor/leaflet", express.static(path.join(__dirname, "node_modules/leaflet/dist")));
app.get("/fonts/jakarta.woff2", (req, res) => res.sendFile(path.join(__dirname,
  "node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2")));
app.use(express.static(path.join(__dirname, "public")));
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  if (req.method === "PUT" || req.method === "DELETE") {
    res.once("finish", () => { if (res.statusCode < 300) disconnectInvalid(io); });
  }
  next();
});
app.use("/api", require("./routes/institutions"));

/* ================= RENDER HEALTH CHECK ================= */

app.get("/healthz", (req, res) => {
  res.status(200).json({
    status: "ok",
    service: "college-bus-tracker",
    timestamp: new Date().toISOString()
  });
});

/* ================= API ROUTES ================= */
app.use("/api/auth", authRoutes);
app.use("/api/buses", busRoutes);
app.use("/api/trips", tripRoutes);
app.use("/api/location", locationRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/public", publicRoutes);

/* ================= ERROR HANDLING ================= */
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ message: "Internal server error." });
});

/* ================= START SERVER ================= */

// Render automatically provides PORT in production.
// Locally, the application uses port 3001.
const PORT = process.env.PORT || 3001;
const HOST = "0.0.0.0";

if (require.main === module) {
  server.listen(PORT, HOST, () => console.log(`SmartBus listening on port ${PORT}`));
}
module.exports = { server, io };
