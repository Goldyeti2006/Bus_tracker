const fs = require("node:fs");
const path = require("node:path");
const bcrypt = require("bcryptjs");
const { createHmac, timingSafeEqual } = require("node:crypto");
const { codeSecret, ownerEmail } = require("../config");

const tables = ["users", "buses", "routes", "trips", "locations"];
const legacy = path.join(__dirname, "../data/database.json");
const dbPath = process.env.SMARTBUS_DB || path.join(__dirname, "../data/smartbus.json");

function codeDigest(code) {
  // A keyed digest supports exact global uniqueness even for codes over 72 bytes.
  return createHmac("sha256", codeSecret).update(code, "utf8").digest("hex");
}

class Store {
  constructor() {
    const file = fs.existsSync(dbPath) ? dbPath : legacy;
    // Fail closed on malformed data. Never replace a damaged database with an empty one.
    const data = this.data = fs.existsSync(file) ?
      JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")) : {};
    data._counters ??= {};
    const migrating = !data.institutions;
    if (migrating) {
      data.institutions = [{
        id: 1, name: "IIIT Dharwad", type: "College", active: true,
        latitude: 15.39186, longitude: 75.02470, codeVersion: 0, version: 0,
      }];
      for (const table of tables) {
        for (const row of data[table] || []) row.institutionId = 1;
      }
    }
    for (const table of [...tables, "institutions"]) {
      data[table] ??= [];
      data._counters[table] = data[table].reduce((max, r) => Math.max(max, r.id), data._counters[table] || 0);
    }
    if (migrating || !fs.existsSync(dbPath)) this._save();
  }

  _save() {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    fs.writeFileSync(dbPath + ".tmp", JSON.stringify(this.data), { mode: 0o600 });
    fs.renameSync(dbPath + ".tmp", dbPath);
  }

  _nextId(table) { return ++this.data._counters[table]; }
  findUserByEmail(email) {
    return this.data.users.find(u => u.email.toLowerCase() === email.trim().toLowerCase());
  }
  emailTaken(email, exceptId) {
    return email.trim().toLowerCase() === ownerEmail ||
      this.data.users.some(u => u.id !== exceptId && u.email.toLowerCase() === email.trim().toLowerCase());
  }
  institution(id) { return this.data.institutions.find(i => i.id === id); }
  forInstitution(id) {
    if (!this.institution(id)) throw new Error("Unknown institution");
    return new CampusDatabase(this, id);
  }
  matchesCode(institution, code) {
    return Boolean(institution?.active && institution.codeHash && typeof code === "string" &&
      timingSafeEqual(Buffer.from(institution.codeHash, "hex"), Buffer.from(codeDigest(code), "hex")));
  }
  saveInstitution(current, fields, code) {
    const next = current || { version: 0, codeVersion: 0, active: true };
    if (code !== undefined) {
      const hash = codeDigest(code);
      if (this.data.institutions.some(i => i.id !== next.id && i.codeHash === hash)) return null;
      next.codeHash = hash;
      next.codeVersion++;
    }
    if (fields.active !== undefined && fields.active !== next.active) next.version++;
    Object.assign(next, fields);
    if (!current) {
      next.id = this._nextId("institutions");
      this.data.institutions.push(next);
    }
    this._save();
    return next;
  }
  admins() {
    return this.data.users.filter(u => u.role === "ADMIN").map(({password, ...admin}) => admin);
  }
  consumeTimeStep(step) {
    if (step <= (this.data.lastOwnerStep || 0)) return false;
    this.data.lastOwnerStep = step;
    this._save();
    return true;
  }
}

// Request-scoped views share the same backing store and global ID counters.
// An ID supplied by a browser is never sufficient to select a record.
class CampusDatabase {
  constructor(store, institutionId) {
    this.store = store;
    this.institutionId = institutionId;
  }
  rows(table) {
    return this.store.data[table].filter(row => row.institutionId === this.institutionId);
  }

  findUserById(id) {
    const user = this.rows("users").find((u) => u.id === id);
    if (!user) return null;
    const { password, ...rest } = user;
    return rest;
  }

  createUser(user) {
    const id = this.store._nextId("users");
    const hashedPassword = bcrypt.hashSync(user.password, 10);
    this.store.data.users.push({
      institutionId: this.institutionId,
      id,
      name: user.name,
      email: user.email,
      password: hashedPassword,
      role: user.role.toUpperCase(),
      phone: user.phone || null,
      status: user.status || "ACTIVE",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    this.store._save();
    return id;
  }

  getUserById(id) {
    return this.findUserById(id);
  }

  updateUser(id, updates) {
    const user = this.rows("users").find((u) => u.id === id);
    if (!user) return null;
    const allowed = ["name", "email", "phone", "status", "password"];
    if (user.role === "ADMIN") allowed.push("institutionId");
    for (const key of Object.keys(updates)) {
      if (allowed.includes(key)) {
        if (key === "password") {
          user.password = bcrypt.hashSync(updates[key], 10);
        } else {
          user[key] = updates[key];
        }
      }
    }
    if (user.role === "ADMIN" || updates.password || updates.email || updates.status) {
      user.version = (user.version || 0) + 1;
    }
    user.updatedAt = new Date().toISOString();
    this.store._save();
    const { password, ...profile } = user;
    return profile;
  }

  deleteUser(id) {
    const idx = this.store.data.users.findIndex((u) => u.institutionId === this.institutionId && u.id === id);
    if (idx === -1) return false;
    this.store.data.users.splice(idx, 1);
    this.store._save();
    return true;
  }

  getAllUsers() {
    return this.rows("users").map(({ password, ...rest }) => rest);
  }

  createBus(bus) {
    const id = this.store._nextId("buses");
    this.store.data.buses.push({
      institutionId: this.institutionId,
      id,
      busNumber: bus.busNumber,
      registration: bus.registration || null,
      routeName: bus.routeName || null,
      status: bus.status || "INACTIVE",
      driverId: bus.driverId || null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    this.store._save();
    return id;
  }

  getAllBuses() {
    const users = new Map(this.rows("users").map(user => [user.id, user]));
    return this.rows("buses").map((bus) => {
      const driver = users.get(bus.driverId);
      return { ...bus, driverName: driver ? driver.name : null, driverPhone: driver ? driver.phone : null };
    });
  }

  getBusById(id) {
    const bus = this.rows("buses").find((b) => b.id === id);
    if (!bus) return null;
    const driver = bus.driverId ? this.rows("users").find((u) => u.id === bus.driverId) : null;
    return { ...bus, driverName: driver ? driver.name : null, driverPhone: driver ? driver.phone : null };
  }

  getBusByIdNumber(busNumber) {
    return this.rows("buses").find((b) => b.busNumber === busNumber) || null;
  }

  updateBus(id, updates) {
    const bus = this.rows("buses").find((b) => b.id === id);
    if (!bus) return null;
    const allowed = ["busNumber", "registration", "routeName", "status", "driverId"];
    for (const key of Object.keys(updates)) {
      if (allowed.includes(key)) bus[key] = updates[key];
    }
    bus.updatedAt = new Date().toISOString();
    this.store._save();
    return this.getBusById(id);
  }

  deleteBus(id) {
    const idx = this.store.data.buses.findIndex((b) => b.institutionId === this.institutionId && b.id === id);
    if (idx === -1) return false;
    this.store.data.buses.splice(idx, 1);
    this.store._save();
    return true;
  }

  getBusesByDriver(driverId) {
    const users = new Map(this.rows("users").map(user => [user.id, user]));
    const buses = this.rows("buses").filter((b) => b.driverId === driverId);
    return buses.map(bus => {
      const driver = users.get(bus.driverId);
      return { ...bus, driverName: driver ? driver.name : null, driverPhone: driver ? driver.phone : null };
    });
  }

  hasUserActiveTrip(userId) {
    return this.rows("trips").some(t => t.driverId === userId && t.status === "ACTIVE");
  }

  createTrip(trip) {
    const id = this.store._nextId("trips");
    this.store.data.trips.push({
      institutionId: this.institutionId,
      id,
      busId: trip.busId,
      driverId: trip.driverId,
      startTime: new Date().toISOString(),
      endTime: null,
      status: "ACTIVE",
      createdAt: new Date().toISOString(),
    });
    this.store._save();
    return id;
  }

  getActiveTripByBus(busId) {
    return this.rows("trips").find((t) => t.busId === busId && t.status === "ACTIVE") || null;
  }

  getActiveTripByDriver(driverId) {
    return this.rows("trips").find((t) => t.driverId === driverId && t.status === "ACTIVE") || null;
  }

  hasActiveTrip(busId) {
    return this.rows("trips").some(t => t.busId === busId && t.status === "ACTIVE");
  }

  endTrip(tripId) {
    const trip = this.rows("trips").find((t) => t.id === tripId);
    if (trip) {
      trip.endTime = new Date().toISOString();
      trip.status = "COMPLETED";
      this.store._save();
    }
  }

  getAllTrips() {
    const buses = new Map(this.rows("buses").map(bus => [bus.id, bus]));
    const users = new Map(this.rows("users").map(user => [user.id, user]));
    return this.rows("trips").map((trip) => {
      const bus = buses.get(trip.busId);
      const driver = users.get(trip.driverId);
      return {
        ...trip,
        busNumber: bus ? bus.busNumber : "Unknown",
        routeName: bus ? bus.routeName : null,
        driverName: driver ? driver.name : "Unknown",
      };
    });
  }

  saveLocation(location) {
    const id = this.store._nextId("locations");
    this.store.data.locations.push({
      institutionId: this.institutionId,
      id,
      busId: location.busId,
      latitude: location.latitude,
      longitude: location.longitude,
      speed: location.speed || null,
      heading: location.heading || null,
      accuracy: location.accuracy || null,
      timestamp: location.timestamp,
      createdAt: new Date().toISOString(),
    });
    this.store._save();
    return id;
  }

  getLatestLocation(busId) {
    const busLocations = this.rows("locations").filter((l) => l.busId === busId);
    if (busLocations.length === 0) return null;
    busLocations.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    return busLocations[0];
  }

  getLocationHistory(busId, limit = 100) {
    const busLocations = this.rows("locations").filter((l) => l.busId === busId);
    busLocations.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
    return busLocations.slice(0, limit);
  }

  // ==================== ROUTES ====================

  createRoute(route) {
    const id = this.store._nextId("routes");
    this.store.data.routes.push({
      institutionId: this.institutionId,
      id,
      name: route.name,
      description: route.description || "",
      stops: route.stops || [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    this.store._save();
    return id;
  }

  getAllRoutes() {
    return this.rows("routes");
  }

  getRouteById(id) {
    return this.rows("routes").find((r) => r.id === id) || null;
  }

  updateRoute(id, updates) {
    const route = this.rows("routes").find((r) => r.id === id);
    if (!route) return null;
    const allowed = ["name", "description", "stops"];
    for (const key of Object.keys(updates)) {
      if (allowed.includes(key)) route[key] = updates[key];
    }
    route.updatedAt = new Date().toISOString();
    this.store._save();
    return this.getRouteById(id);
  }

  deleteRoute(id) {
    const idx = this.store.data.routes.findIndex((r) => r.institutionId === this.institutionId && r.id === id);
    if (idx === -1) return false;
    this.store.data.routes.splice(idx, 1);
    this.store._save();
    return true;
  }
}

module.exports = new Store();
