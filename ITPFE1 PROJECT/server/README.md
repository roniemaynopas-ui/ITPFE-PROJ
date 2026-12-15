# LodgeFinder API

This Express REST API is a separate development server. The existing browser app is not yet wired to call it.

## Run

From this directory in PowerShell:

```powershell
npm install
$env:ADMIN_EMAIL = "admin@lodgefinder.local"
$env:ADMIN_PASSWORD = "replace-with-a-strong-password"
$env:JWT_SECRET = "replace-with-a-random-secret-at-least-32-characters"
npm start
```

The API listens on `http://127.0.0.1:3000`. If admin environment variables are omitted, guest registration and public lodge routes work, but there is no admin account. Set `CORS_ORIGINS` to a comma-separated allowlist if the frontend is served from a different origin.

Passwords are hashed with Node's `scrypt`; signed bearer tokens expire after one hour. This server currently stores users, lodges, favorites, and reservations in memory, so the data resets when the process restarts. Add a database before using it for persistent data or deployment. The API and frontend are not integrated yet.

## Routes

| Method | Path | Access | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Health check |
| `GET` | `/api/lodges` | Public | List available lodges |
| `GET` | `/api/lodges/:id` | Public | Get an available lodge |
| `GET` | `/api/lodges?includeUnavailable=true` | Admin | List every lodge |
| `POST` | `/api/auth/register` | Public | Register a guest and return a token |
| `POST` | `/api/auth/login` | Public | Sign in and return a token |
| `GET`, `PATCH` | `/api/auth/me` | Signed in | Read or update the current profile |
| `GET` | `/api/favorites` | Guest | List the signed-in guest's favorites |
| `PUT`, `DELETE` | `/api/favorites/:lodgeId` | Guest | Add or remove a favorite |
| `GET`, `POST` | `/api/reservations` | Guest | List own reservations or create one |
| `DELETE` | `/api/reservations/:id` | Guest | Delete one of the guest's own reservations |
| `DELETE` | `/api/reservations` | Guest | Delete all of the signed-in guest's reservations |
| `PATCH` | `/api/reservations/:id/cancel` | Guest | Cancel own pending reservation |
| `GET` | `/api/admin/reservations` | Admin | List all reservations |
| `PATCH` | `/api/admin/reservations/:id/status` | Admin | Approve or reject a pending reservation |
| `GET` | `/api/admin/summary` | Admin | Read dashboard counts |
| `POST` | `/api/admin/lodges` | Admin | Create a lodge |
| `PUT`, `DELETE` | `/api/admin/lodges/:id` | Admin | Replace or delete a lodge |
| `PATCH` | `/api/admin/lodges/:id/availability` | Admin | Change lodge availability |
| `PATCH`, `DELETE` | `/api/admin/lodges/:id/location` | Admin | Update or remove a lodge location |

Send the token returned by registration or login on protected requests:

```http
Authorization: Bearer <token>
```

JSON errors use `{ "error": "..." }`. Lodge create/update bodies use the same fields as the admin lodge form. Reservation creation expects `lodgeId`, `checkIn` and `checkOut` (`YYYY-MM-DD`), and `guests`.

## Tests

```powershell
npm test
```
