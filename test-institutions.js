const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { TOTP, Secret } = require("otpauth");
const bcrypt = require("bcryptjs");
const { io: connect } = require("socket.io-client");

test("SmartBus institution lifecycle", { timeout: 30000 }, async t => {
  fs.mkdirSync(".work", { recursive: true });
  const dir = fs.mkdtempSync(path.resolve(".work", "test-"));
  const dbPath = path.join(dir, "fixture.json");
  const password = randomBytes(20).toString("hex");
  const otp = new TOTP({ secret: new Secret() });
  const email = "owner@example.org";
  Object.assign(process.env, {
    NODE_ENV: "test", JWT_SECRET: randomBytes(32).toString("hex"), CODE_SECRET: randomBytes(32).toString("hex"),
    SMARTBUS_DB: dbPath, SUPER_ADMIN_EMAIL: email, SUPER_ADMIN_PASSWORD_HASH: bcrypt.hashSync(password, 4),
    SUPER_ADMIN_TOTP_SECRET: otp.secret.base32,
  });
  fs.writeFileSync(dbPath, JSON.stringify({
    buses: [{ id: 7, busNumber: "01", status: "INACTIVE" }],
    users: [{ id: 4, email: "admin@example.org", name: "Admin", status: "ACTIVE", role: "ADMIN",
      password: bcrypt.hashSync(password, 4) }],
  }));
  const { server, io } = require("./server");
  const clients = [];
  t.after(() => {
    clients.forEach(c => c.close());
    io.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;

  async function api(method, endpoint, token, body, expected = 200) {
    const response = await fetch(base + "/api/" + endpoint, {
      method, headers: { authorization: "Bearer " + (token || ""), "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    assert.equal(response.status, expected, method + " " + endpoint + " " + (data.message || ""));
    return data;
  }
  const get = (url, token, status) => api("GET", url, token, null, status);
  const post = (url, token, body, status) => api("POST", url, token, body, status);
  const put = (url, token, body, status) => api("PUT", url, token, body, status);
  const login = async (email, token) => (await post("auth/login", token, { email, password })).token;
  const access = async (institutionId, code) => (await post("institutions/verify", null, { institutionId, code })).token;
  function socket(token) {
    const client = connect(base, { transports: ["websocket"], auth: { token }, reconnection: false, forceNew: true });
    clients.push(client);
    return client;
  }

  let owner, a, b, viewer, viewerB, student, driver, bus, second, person, map;
  const codeA = "q".repeat(100) + "01";
  const codeB = "q".repeat(100) + "02";
  const school = { name: "Test School", type: "School", latitude: 13, longitude: 76 };

  await t.test("password step grants only a challenge, authenticator grants management access", async () => {
    const { challenge } = await post("super/login", null, { email, password });
    await get("super/overview", challenge, 401);
    await post("super/verify", challenge, { otp: "bad" }, 401);
    const value = otp.generate();
    owner = (await post("super/verify", challenge, { otp: value })).token;
    await post("super/verify", challenge, { otp: value }, 401);
    assert.equal((await get("super/overview", owner)).admins.length, 1);
    await get("buses", owner, 401);
  });
  await t.test("existing data belongs to IIIT Dharwad, locked until a code is set", async () => {
    a = await login("admin@example.org");
    await get("super/overview", a, 401);
    assert.equal((await get("buses", a)).buses[0].id, 7);
    assert.equal((await get("institutions")).institutions.length, 0);
    await put("institution", a, { code: codeA });
    const list = (await get("institutions")).institutions;
    assert.deepEqual(list, [{ id: 1, name: "IIIT Dharwad", type: "College" }]);
  });
  await t.test("unique codes, scoped administrators and viewer access", async () => {
    await post("super/institutions", owner, { ...school, code: codeA }, 409);
    second = (await post("super/institutions", owner, { ...school, code: codeB }, 201)).institution;
    assert.equal(second.id, 2);
    person = (await post("super/admins", owner, {
      name: "Second Admin", email: "second@example.org", password, institutionId: 2,
    }, 201)).admin;
    assert.ok(!("password" in person));
    b = await login(person.email);
    await put("institution", b, { code: codeA }, 409);
    await post("institutions/verify", null, { institutionId: 2, code: codeA }, 401);
    viewer = await access(1, codeA);
    viewerB = await access(2, codeB);
    await get("public/buses", null, 401);
    await get("admin/routes", viewer, 403);
    assert.equal((await get("public/buses", viewerB)).buses.length, 0);
    bus = (await post("buses", b, { busNumber: "01", institutionId: 1 }, 201)).bus;
    assert.equal(bus.institutionId, 2);
    assert.equal((await get("public/buses", viewer)).buses.length, 1);
    await get("public/buses/" + bus.id, viewer, 404);
    await put("buses/7", b, { busNumber: "02" }, 404);
    await api("DELETE", "buses/7", b, null, 404);
    await post("admin/routes", a, { name: "Campus" }, 201);
    assert.deepEqual((await get("public/routes", viewerB)).routes, []);
    assert.equal((await get("auth/users", a)).users.length, 1);
  });
  await t.test("student accounts follow the selected institution", async () => {
    const profile = { email: "student@example.org", name: "Student", password };
    await post("auth/register", null, profile, 401);
    await post("auth/register", viewerB, profile, 201);
    await post("auth/login", viewer, profile, 403);
    student = await login(profile.email, viewerB);
    assert.equal((await get("public/buses", student)).buses[0].id, bus.id);
  });
  await t.test("trip, live map and location history stay within the driver's institution", async () => {
    await post("auth/drivers", b, { email: "driver@example.org", name: "Driver", password }, 201);
    driver = await login("driver@example.org");
    await post("trips/start", driver, { busId: 7 }, 404);
    await post("trips/start", driver, { busId: bus.id }, 201);
    const driverSocket = socket(driver);
    await once(driverSocket, "connect");
    driverSocket.emit("driver:join-bus", bus.id);
    await once(driverSocket, "joined");
    map = socket(viewerB);
    await once(map, "connect");
    map.emit("student:join-bus", bus.id);
    await once(map, "joined");
    const other = socket(viewer);
    await once(other, "connect");
    other.emit("student:join-bus", bus.id);
    other.emit("student:join-bus", 7);
    assert.equal((await once(other, "joined"))[0].room, "bus-7");
    assert.equal(io.sockets.sockets.get(other.id).rooms.has("bus-" + bus.id), false);
    const events = Promise.all([once(map, "location:update"), once(driverSocket, "location:update")]);
    await post("location/update", driver, { busId: bus.id, latitude: 13, longitude: 76 }, 201);
    for (const [point] of await events) assert.equal(point.busId, bus.id);
    assert.equal((await get("public/location/" + bus.id, viewerB)).trip.driverName, "Driver");
    await get("public/location/" + bus.id + "/history", viewer, 404);
    assert.deepEqual((await get("trips/active", a)).trips, []);
    await post("trips/stop", driver, {});
    assert.equal((await get("trips/my-trip", driver)).trip, null);
  });
  await t.test("code rotation disconnects open viewers and preserves staff access", async () => {
    const disconnected = once(map, "disconnect");
    await put("institution", b, { code: "7" });
    await disconnected;
    await get("public/routes", viewerB, 401);
    await get("buses", student, 401);
    await get("buses", driver);
    await get("public/buses", viewer);
    viewerB = await access(2, "7");
    assert.ok(!fs.readFileSync(dbPath, "utf8").includes(codeA));
  });
  await t.test("changes to admins and institution availability invalidate old sessions", async () => {
    await put("super/admins/" + person.id, owner, { ...person, institutionId: 1 });
    await get("buses", b, 401);
    const moved = await login(person.email);
    assert.equal((await get("buses", moved)).buses[0].id, 7);
    await api("DELETE", "super/admins/" + person.id, owner);
    await get("buses", moved, 401);
    await put("super/institutions/2", owner, { ...school, active: false });
    assert.equal((await get("institutions")).institutions.length, 1);
    await get("public/buses", viewerB, 401);
    await get("buses", driver, 401);
  });
});
