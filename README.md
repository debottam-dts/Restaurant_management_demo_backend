# Hungry Birds: Restaurant Management API (backend)

Express 5 + Sequelize + **MySQL**. This is the API for the Hungry Birds restaurant app. The web app lives in the
[frontend repo](https://github.com/debottam-dts/Restaurant_management_demo_frontend).

Features: sign up with email verification, login, forgot / reset password, profile, delete account, and per-account
management of staff, tables, menu items, customers and orders, plus dashboard statistics.

## Requirements

- Node.js 20.9 or newer (built on Node 24)
- MySQL 8, running locally or reachable over the network
- Git

## Run it on a new device

```bash
git clone https://github.com/debottam-dts/Restaurant_management_demo_backend.git
cd Restaurant_management_demo_backend
npm install
cp .env.example .env      # then edit .env (see below)
npm run dev               # or: npm start
```

You should see `API running on http://localhost:5000`. Check it with `GET http://localhost:5000/api/health`
(it answers `"db":"up"` when MySQL is reachable).

The `restaurant_db` database and all tables are created automatically on first start, and later schema
changes are applied by the numbered steps in `src/config/migrate.js`. The MySQL user therefore needs permission to
create databases.

### Settings (`.env`)

| Setting | Meaning |
|---|---|
| `PORT` | API port (default `5000`). |
| `NODE_ENV` | `development` or `production`. |
| `FRONTEND_URL` | The one web address allowed to call the API (CORS), for example `http://localhost:3000`. |
| `JWT_SECRET` | Random secret, **at least 32 characters**. The server refuses to start with a short or placeholder value. Generate one: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"` |
| `JWT_EXPIRES_IN` | Login lifetime, for example `1d`. |
| `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASS` | MySQL connection. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Outgoing email. If `SMTP_HOST` is empty, verification and reset links are printed in the server console instead (development only). |
| `TRUST_PROXY` | Number of reverse proxies in front of the API (for example `1` behind nginx) so rate limiting sees real client IPs. |
| `DB_POOL_MAX` | Maximum MySQL connections (default `15`). |

### First use

There is no seed data. Register an account in the web app, open the verification link (from your inbox, or from the
server console when no SMTP is configured), then log in.

## Open it from another device on the same network

1. Find the computer's IP address, for example `192.168.1.20`.
2. In this repo's `.env` set `FRONTEND_URL=http://192.168.1.20:3000`.
3. In the frontend repo's `.env.local` set `NEXT_PUBLIC_API_URL=http://192.168.1.20:5000/api` and start it with `npm run dev -- -H 0.0.0.0`.
4. Allow ports 3000 and 5000 through the firewall, restart both servers, and open `http://192.168.1.20:3000` on the other device.

## Moving your data to another device

A fresh install starts with an empty database. To bring existing data along:

```bash
mysqldump -u root -p restaurant_db > backup.sql     # on the old device
mysql -u root -p restaurant_db < backup.sql         # on the new device (create the database first, or start the API once)
```

## Production

```bash
NODE_ENV=production npm start
```

In production the server refuses to start unless it has a dedicated (non-`root`) database user with a password,
`FRONTEND_URL`, `SMTP_HOST` and a strong `JWT_SECRET`. Put it behind HTTPS (for example nginx) and set `TRUST_PROXY`.

## Project layout

```
src/
  app.js            Express app: security headers, CORS, rate limits, routes, error handler
  server.js         Startup checks, database setup, graceful shutdown
  config/           db.js (connection pool), env.js (startup checks), migrate.js (versioned migrations)
  controllers/      auth.controller.js, crud.js (shared owner-scoped CRUD)
  middleware/       auth.js (JWT), validate.js
  models/           Sequelize models and associations
  routes/           auth, staff, tables, menu, customers, orders, dashboard
  utils/            mailer, tokens, dates, phones, like
```

All data is scoped to the logged-in account. Mobile numbers must be 10 digits and unique across the owner's account,
staff and customers.

## Tests

```bash
npm test
```

Runs the automated API tests (about 300, roughly 100 seconds). They use a separate database
(`restaurant_test`, created automatically; override with `TEST_DB_NAME`) and never touch your real
data. The suite refuses to run against a database whose name does not contain `test`. No real e-mails
are sent. Run one file with `node --test tests/orders.test.js`.
