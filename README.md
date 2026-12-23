# SmartBus · School and college bus tracking

**Start here** — [Multi-institution setup and deployment](MULTI-SCHOOL.md).
The current server uses JSON storage. Set up the private configuration before running the app.
The PostgreSQL instructions below describe a previous version and do not apply to this build.

## Previous PostgreSQL version

Node.js + Express + Socket.IO backend with a PostgreSQL database, an admin
website, a student tracking website and an Android driver app.

## What's Working

- **User Authentication**: Register/Login with JWT tokens and bcrypt password hashing
- **Role-Based Access**: ADMIN, DRIVER, STUDENT roles with proper access control
- **Bus Management**: CRUD operations for buses with driver assignment
- **Trip Management**: Start/stop trips, one active trip per driver / per bus
- **Location Storage**: Save and retrieve GPS coordinates with validation
- **Real-Time Socket.IO**: WebSocket server broadcasting location updates and trip status
- **Location Freshness**: Timestamps show LIVE/AGING/STALE status
- **Coordinate Validation**: Rejects invalid lat/lng values
- **PostgreSQL persistence**: all application data lives in PostgreSQL (`DATABASE_URL`)

## Requirements

- Node.js 18+
- A PostgreSQL database (a Render PostgreSQL instance works out of the box)

## Configuration

The application reads its configuration from environment variables:

| Variable             | Required | Default | Purpose                                                        |
| -------------------- | -------- | ------- | -------------------------------------------------------------- |
| `DATABASE_URL`       | **yes**  | —       | PostgreSQL connection string. Never logged.                     |
| `DATABASE_SSL`       | no       | enabled | Set to `false` for a local database without TLS.                |
| `DATABASE_POOL_MAX`  | no       | `10`    | Maximum pooled connections.                                     |
| `DB_INIT_ON_START`   | no       | enabled | Set to `false` to skip schema init on boot (schema already made).|
| `PORT`               | no       | `3001`  | HTTP port (Render sets this automatically).                     |

## How to Run

```bash
npm install

# 1. Create the schema (idempotent — safe to run repeatedly)
DATABASE_URL="postgresql://user:pass@host:5432/dbname" npm run db:init

# 2. Start the server
DATABASE_URL="postgresql://user:pass@host:5432/dbname" npm start
```

Server runs at `http://localhost:3001`. The schema is also created automatically
on boot unless `DB_INIT_ON_START=false`.

### Local PostgreSQL (no TLS)

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/bus_tracker" \
DATABASE_SSL=false \
npm run db:init
```

### Health checks

- `GET /healthz` — liveness (process is up, does not touch the database)
- `GET /health/db` — readiness (PostgreSQL reachable, schema present, pool stats)

```bash
curl http://localhost:3001/health/db
```

## Database Schema

Five tables, created by `database/schema.js` via `npm run db:init`:

| Table       | Purpose                          | Key columns                                                                 |
| ----------- | -------------------------------- | --------------------------------------------------------------------------- |
| `users`     | Admins, drivers, students        | `id`, `name`, `email` (unique, case-insensitive), `password` (bcrypt), `role`, `phone`, `status` |
| `buses`     | Fleet                            | `id`, `bus_number` (unique), `registration`, `route_name`, `status`, `driver_id` → `users` |
| `routes`    | Named routes with JSONB stops    | `id`, `name` (unique), `description`, `stops` (JSONB)                        |
| `trips`     | Trip lifecycle                   | `id`, `bus_id` → `buses`, `driver_id` → `users`, `status`, `start_time`, `end_time` |
| `locations` | GPS history                      | `id`, `bus_id` → `buses`, `latitude`, `longitude`, `speed`, `heading`, `accuracy`, `timestamp` |

Indexes back every hot query path: `locations (bus_id, timestamp DESC, id DESC)`,
trip lookups by bus/driver/status, bus lookups by driver/status, case-insensitive
unique email, unique bus number and route name, and a GIN index on `routes.stops`.

Two **partial unique indexes** enforce the business rules at the database level:

- `trips_one_active_per_bus` — at most one `ACTIVE` trip per bus
- `trips_one_active_per_driver` — at most one `ACTIVE` trip per driver

Foreign keys: `buses.driver_id` → `users` (`ON DELETE SET NULL`), and
`trips`/`locations` → `buses`/`users` (`ON DELETE CASCADE`).

## Schema Initialization

`npm run db:init` runs `database/init.js`, which is fully idempotent:

- every statement uses `IF NOT EXISTS`, so **existing tables and records are never
  dropped, truncated or modified**
- foreign keys are added only if absent (checked against `pg_constraint`)
- running it twice is a no-op

It **never** imports data from `data/database.json`; that file is kept only as a
backup and is not read at runtime.

## Testing

```bash
# Offline checks (no database needed): SQL validity, shaping, idempotency
npm test --silent || true          # see notes below
node test-db-sql.js

# Live integration (server running + DATABASE_URL set)
TEST_ADMIN_EMAIL=admin@example.com TEST_ADMIN_PASSWORD=secret node test-smoke.js
TEST_ADMIN_EMAIL=admin@example.com TEST_ADMIN_PASSWORD=secret node test-live-db.js
TEST_ADMIN_EMAIL=admin@example.com TEST_ADMIN_PASSWORD=secret node test-socket.js
```

The admin account must already exist (public ADMIN registration is intentionally
disabled). Create the first admin directly in PostgreSQL:

```sql
-- generate a hash: node -e "console.log(require('bcryptjs').hashSync('yourpassword',10))"
INSERT INTO users (name, email, password, role, status)
VALUES ('Admin', 'admin@example.com', '<bcrypt-hash>', 'ADMIN', 'ACTIVE');
```

> `test-phase1.js`, `test-security.js` and `test-e2e.js` still contain
> pre-migration expectations (they assume public ADMIN registration works).
> Those assertions fail independently of the database backend.

## Project Structure

```
bus_tracker/
├── server.js                    # Express + Socket.IO server, health checks
├── package.json                 # Dependencies + db:init / db:health scripts
├── database/
│   ├── db.js                    # PostgreSQL data-access layer (connection pool)
│   ├── schema.js                # Idempotent table/index/constraint definitions
│   └── init.js                  # `npm run db:init` entry point
├── middleware/
│   ├── auth.js                  # JWT authentication
│   └── roleCheck.js             # Role-based access control
├── routes/
│   ├── auth.js                  # Register/Login/Profile/driver+student admin
│   ├── buses.js                 # Bus CRUD
│   ├── trips.js                 # Start/Stop trips
│   ├── location.js              # Location update/retrieve
│   ├── admin.js                 # Route management
│   └── public.js                # Unauthenticated tracking endpoints
├── utils/
│   ├── gps.js                   # Haversine, validation, throttling
│   └── dbErrors.js              # Credential-redacting error helpers
├── socket/
│   └── index.js                 # Socket.IO rooms & broadcasting
└── public/                      # Admin, driver and student web clients
```

## Tech Stack

- Express.js — Backend server
- Socket.IO — Real-time location broadcasting
- **PostgreSQL** (`pg`) — Persistent database, connection pool, parameterized SQL
- bcryptjs — Password hashing
- jsonwebtoken — Authentication tokens
- Leaflet.js + OpenStreetMap — Maps
- Vanilla HTML/CSS/JS — Frontend
