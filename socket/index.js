const { Server } = require("socket.io");
const { readSession } = require("../middleware/auth");

function initializeSocket(server) {
  const io = new Server(server);
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    const current = readSession(token);
    if (!current) return next(new Error("Sign-in required"));
    socket.data.token = token;
    socket.data.expires = current.expires;
    next();
  });

  io.on("connection", socket => {
    const timer = setTimeout(() => socket.disconnect(true), socket.data.expires * 1000 - Date.now());
    socket.on("disconnect", () => clearTimeout(timer));

    function join(busId, driver) {
      const current = readSession(socket.data.token);
      if (!current) return socket.disconnect(true);
      if (driver && current.user.role !== "DRIVER") return;
      const db = current.db;
      if (!Number.isSafeInteger(busId) || !db.getBusById(busId)) return;
      // IDs are globally allocated by the shared store.
      const room = `bus-${busId}`;
      socket.join(room);
      if (!driver) {
        const latest = db.getLatestLocation(busId);
        if (latest) socket.emit("location:update", { ...latest, isHistorical: true });
        const trip = db.getActiveTripByBus(busId);
        if (trip) {
          const person = db.findUserById(trip.driverId);
          socket.emit("trip:status", { busId, isHistorical: true, status: "STARTED",
            trip: { ...trip, driverName: person?.name, driverPhone: person?.phone } });
        }
      }
      socket.emit("joined", { room });
    }
    socket.on("driver:join-bus", id => join(id, true));
    socket.on("student:join-bus", id => join(id, false));
    for (const event of ["driver:leave-bus", "student:leave-bus"]) {
      socket.on(event, id => { if (Number.isSafeInteger(id)) socket.leave(`bus-${id}`); });
    }
  });
  return io;
}

// Revocation must apply to clients that have already joined a live room.
function disconnectInvalid(io) {
  for (const socket of io.sockets.sockets.values()) {
    if (!readSession(socket.data.token)) socket.disconnect(true);
  }
}
module.exports = { initializeSocket, disconnectInvalid };
