import { randomBytes, randomUUID, scrypt as scryptCallback, timingSafeEqual, createHmac } from "node:crypto";
import { promisify } from "node:util";
import express from "express";
import { seedLodges } from "./seed.js";

const scrypt = promisify(scryptCallback);
const reservationStatuses = new Set(["approved", "rejected"]);
const lodgeStatuses = new Set(["available", "fully_booked", "unavailable"]);
const regions = new Set(["Luzon", "Visayas & Islands"]);
const tokenHeader = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sendError(res, error) {
  const status = Number.isInteger(error.status) ? error.status : 500;
  if (status === 500) console.error(error);
  res.status(status).json({ error: status === 500 ? "Internal server error." : error.message });
}

function safeUser(user) {
  return { id: user.id, name: user.name, email: user.email, location: user.location, role: user.role };
}

function normalizedEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

async function verifyPassword(password, storedHash) {
  const [saltHex, hashHex] = storedHash.split(":");
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function makeToken(user, secret, now) {
  const payload = Buffer.from(JSON.stringify({
    sub: user.id,
    exp: Math.floor(now().getTime() / 1000) + 60 * 60
  })).toString("base64url");
  const content = `${tokenHeader}.${payload}`;
  const signature = createHmac("sha256", secret).update(content).digest("base64url");
  return `${content}.${signature}`;
}

function readToken(token, secret, now) {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== tokenHeader) return null;
  const content = `${parts[0]}.${parts[1]}`;
  const expected = createHmac("sha256", secret).update(content).digest();
  let actual;
  try {
    actual = Buffer.from(parts[2], "base64url");
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (typeof claims.sub !== "string" || !Number.isInteger(claims.exp)
      || claims.exp <= Math.floor(now().getTime() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

function validateLodge(values) {
  if (!values || typeof values !== "object" || Array.isArray(values)) {
    throw httpError(400, "Provide lodge details as a JSON object.");
  }
  const price = Number(values.price);
  const guests = Number(values.guests);
  const bedrooms = Number(values.bedrooms);
  const baths = Number(values.baths);
  const latitude = Number(values.latitude ?? values.coordinates?.[0]);
  const longitude = Number(values.longitude ?? values.coordinates?.[1]);
  const city = typeof values.city === "string" ? values.city.trim() : "";
  const municipality = typeof values.municipality === "string" ? values.municipality.trim() : "";
  const province = typeof values.province === "string" ? values.province.trim() : "";
  const name = typeof values.name === "string" ? values.name.trim() : "";
  const description = typeof values.description === "string" ? values.description.trim() : "";
  const image = typeof values.image === "string" ? values.image.trim() : "";
  const region = values.region;
  const status = values.status || "available";

  if (!name || !description || !image || !city || !municipality || !province) {
    throw httpError(400, "Complete the lodge name, description, photo, and location fields.");
  }
  if (!Number.isFinite(price) || price < 1 || !Number.isInteger(guests) || guests < 1
    || !Number.isInteger(bedrooms) || bedrooms < 1 || !Number.isInteger(baths) || baths < 1) {
    throw httpError(400, "Enter a valid nightly price, guest capacity, bedroom count, and bathroom count.");
  }
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw httpError(400, "Enter valid map coordinates.");
  }
  if (!lodgeStatuses.has(status)) throw httpError(400, "Choose a valid lodge status.");
  if (!regions.has(region)) throw httpError(400, "Choose a valid region.");

  const amenities = Array.isArray(values.amenities)
    ? values.amenities
    : String(values.amenities || "").split(",");
  return {
    name,
    description,
    location: `${city}, ${province}`,
    region,
    city,
    municipality,
    province,
    price,
    guests,
    bedrooms,
    baths,
    type: typeof values.type === "string" && values.type.trim() ? values.type.trim() : "Lodge",
    status,
    image,
    coordinates: [latitude, longitude],
    amenities: amenities.map(item => String(item).trim()).filter(Boolean)
  };
}

function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date;
}

export function createApp({
  initialLodges = seedLodges,
  jwtSecret = process.env.JWT_SECRET || randomBytes(32).toString("base64url"),
  adminEmail = process.env.ADMIN_EMAIL,
  adminPassword = process.env.ADMIN_PASSWORD,
  corsOrigins = process.env.CORS_ORIGINS || "http://127.0.0.1:8000,http://localhost:8000",
  now = () => new Date()
} = {}) {
  if (jwtSecret.length < 32) throw new Error("JWT_SECRET must be at least 32 characters.");
  if (Boolean(adminEmail) !== Boolean(adminPassword)) {
    throw new Error("Set both ADMIN_EMAIL and ADMIN_PASSWORD to enable the admin account.");
  }
  if (adminPassword && adminPassword.length < 8) {
    throw new Error("ADMIN_PASSWORD must be at least 8 characters.");
  }

  const store = {
    lodges: initialLodges.map(lodge => structuredClone(lodge)),
    users: [],
    favorites: new Map(),
    reservations: []
  };
  if (adminEmail && adminPassword) {
    store.users.push({
      id: randomUUID(),
      name: "LodgeFinder Admin",
      email: normalizedEmail(adminEmail),
      passwordHash: null,
      role: "admin",
      location: ""
    });
  }

  const app = express();
  const allowedOrigins = new Set(corsOrigins.split(",").map(origin => origin.trim()).filter(Boolean));
  app.use((req, res, next) => {
    const origin = req.get("origin");
    if (origin && allowedOrigins.has(origin)) {
      res.set("Access-Control-Allow-Origin", origin);
      res.set("Vary", "Origin");
      res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    }
    if (req.method === "OPTIONS") {
      return res.sendStatus(!origin || allowedOrigins.has(origin) ? 204 : 403);
    }
    next();
  });
  app.use(express.json({ limit: "2mb" }));

  const adminUser = store.users.find(user => user.role === "admin");
  const adminPasswordHash = adminUser ? hashPassword(adminPassword) : null;

  function authenticate(req, res, next) {
    const authorization = req.get("authorization") || "";
    const match = /^Bearer (.+)$/i.exec(authorization);
    const claims = match ? readToken(match[1], jwtSecret, now) : null;
    const user = claims && store.users.find(item => item.id === claims.sub);
    if (!user) {
      return res.status(401).json({ error: "Sign in with a valid bearer token." });
    }
    req.user = user;
    next();
  }

  function requireAdmin(req, res, next) {
    if (req.user.role !== "admin") return res.status(403).json({ error: "An admin account is required." });
    next();
  }

  function requireGuest(req, res, next) {
    if (req.user.role !== "guest") return res.status(403).json({ error: "This action is only available to guest accounts." });
    next();
  }

  function findLodge(id, { includeUnavailable = false } = {}) {
    const lodge = store.lodges.find(item => item.id === id);
    return lodge && (includeUnavailable || lodge.status === "available") ? lodge : null;
  }

  app.get("/api/health", (req, res) => res.json({ status: "ok" }));

  app.post("/api/auth/register", async (req, res, next) => {
    try {
      const { name, email, password } = req.body || {};
      const normalized = normalizedEmail(email);
      if (typeof name !== "string" || !name.trim()
        || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
        || typeof password !== "string" || password.length < 6) {
        throw httpError(400, "Enter a name, valid email address, and password with at least 6 characters.");
      }
      if (store.users.some(user => user.email === normalized)) {
        throw httpError(409, "An account with this email already exists.");
      }
      const user = {
        id: randomUUID(),
        name: name.trim(),
        email: normalized,
        passwordHash: await hashPassword(password),
        role: "guest",
        location: ""
      };
      store.users.push(user);
      store.favorites.set(user.id, new Set());
      res.status(201).json({ user: safeUser(user), token: makeToken(user, jwtSecret, now) });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const email = normalizedEmail(req.body?.email);
      const password = req.body?.password;
      if (typeof password !== "string") throw httpError(400, "Enter an email address and password.");
      const user = store.users.find(item => item.email === email);
      if (user?.role === "admin") user.passwordHash = await adminPasswordHash;
      const valid = user && user.passwordHash && await verifyPassword(password, user.passwordHash);
      if (!valid) throw httpError(401, "The email or password is incorrect.");
      res.json({ user: safeUser(user), token: makeToken(user, jwtSecret, now) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/auth/me", authenticate, (req, res) => res.json({ user: safeUser(req.user) }));
  app.patch("/api/auth/me", authenticate, (req, res, next) => {
    try {
      const { name, location } = req.body || {};
      if (typeof name !== "string" || !name.trim() || typeof location !== "string") {
        throw httpError(400, "Enter a name and location for your profile.");
      }
      req.user.name = name.trim();
      req.user.location = location.trim();
      res.json({ user: safeUser(req.user) });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/lodges", (req, res, next) => {
    try {
      const includeUnavailable = req.query.includeUnavailable === "true";
      if (req.query.includeUnavailable !== undefined && !["true", "false"].includes(req.query.includeUnavailable)) {
        throw httpError(400, "includeUnavailable must be true or false.");
      }
      if (includeUnavailable) {
        return authenticate(req, res, () => requireAdmin(req, res, () => res.json(store.lodges)));
      }
      res.json(store.lodges.filter(lodge => lodge.status === "available"));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/lodges/:id", (req, res) => {
    const lodge = findLodge(req.params.id);
    if (!lodge) return res.status(404).json({ error: "Lodge listing not found." });
    res.json(lodge);
  });

  app.post("/api/admin/lodges", authenticate, requireAdmin, (req, res, next) => {
    try {
      const lodge = {
        id: `lodge-${randomUUID()}`,
        ...validateLodge(req.body),
        rating: 0,
        reviews: 0
      };
      store.lodges.push(lodge);
      res.status(201).json(lodge);
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/admin/lodges/:id", authenticate, requireAdmin, (req, res, next) => {
    try {
      const lodge = findLodge(req.params.id, { includeUnavailable: true });
      if (!lodge) throw httpError(404, "Lodge listing not found.");
      Object.assign(lodge, validateLodge(req.body));
      res.json(lodge);
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/admin/lodges/:id", authenticate, requireAdmin, (req, res) => {
    const index = store.lodges.findIndex(item => item.id === req.params.id);
    if (index < 0) return res.status(404).json({ error: "Lodge listing not found." });
    store.lodges.splice(index, 1);
    res.status(204).end();
  });

  app.patch("/api/admin/lodges/:id/availability", authenticate, requireAdmin, (req, res) => {
    const lodge = findLodge(req.params.id, { includeUnavailable: true });
    if (!lodge) return res.status(404).json({ error: "Lodge listing not found." });
    if (!lodgeStatuses.has(req.body?.status)) return res.status(400).json({ error: "Choose a valid lodge status." });
    lodge.status = req.body.status;
    res.json(lodge);
  });

  app.patch("/api/admin/lodges/:id/location", authenticate, requireAdmin, (req, res) => {
    const lodge = findLodge(req.params.id, { includeUnavailable: true });
    if (!lodge) return res.status(404).json({ error: "Lodge listing not found." });
    const { city, municipality, province, latitude, longitude } = req.body || {};
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (typeof city !== "string" || !city.trim() || typeof municipality !== "string" || !municipality.trim()
      || typeof province !== "string" || !province.trim()
      || !Number.isFinite(lat) || lat < -90 || lat > 90
      || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      return res.status(400).json({ error: "Enter a complete address and valid latitude and longitude." });
    }
    lodge.city = city.trim();
    lodge.municipality = municipality.trim();
    lodge.province = province.trim();
    lodge.location = `${lodge.city}, ${lodge.province}`;
    lodge.coordinates = [lat, lng];
    res.json(lodge);
  });

  app.delete("/api/admin/lodges/:id/location", authenticate, requireAdmin, (req, res) => {
    const lodge = findLodge(req.params.id, { includeUnavailable: true });
    if (!lodge) return res.status(404).json({ error: "Lodge listing not found." });
    lodge.city = "";
    lodge.municipality = "";
    lodge.province = "";
    lodge.location = "";
    lodge.coordinates = [null, null];
    res.status(204).end();
  });

  app.get("/api/favorites", authenticate, requireGuest, (req, res) => {
    const favorites = store.favorites.get(req.user.id) || new Set();
    res.json([...favorites].map(id => findLodge(id)).filter(Boolean));
  });

  app.put("/api/favorites/:lodgeId", authenticate, requireGuest, (req, res) => {
    if (!findLodge(req.params.lodgeId)) return res.status(404).json({ error: "This lodge is not available." });
    const favorites = store.favorites.get(req.user.id) || new Set();
    favorites.add(req.params.lodgeId);
    store.favorites.set(req.user.id, favorites);
    res.json({ favorite: true, lodgeId: req.params.lodgeId });
  });

  app.delete("/api/favorites/:lodgeId", authenticate, requireGuest, (req, res) => {
    const favorites = store.favorites.get(req.user.id) || new Set();
    favorites.delete(req.params.lodgeId);
    store.favorites.set(req.user.id, favorites);
    res.json({ favorite: false, lodgeId: req.params.lodgeId });
  });

  app.post("/api/reservations", authenticate, requireGuest, (req, res, next) => {
    try {
      const { lodgeId, checkIn, checkOut, guests } = req.body || {};
      const lodge = findLodge(lodgeId);
      if (!lodge) throw httpError(404, "This lodge is no longer available.");
      const start = parseDate(checkIn);
      const end = parseDate(checkOut);
      if (!start || !end) throw httpError(400, "Choose valid check-in and check-out dates.");
      const nights = Math.round((end - start) / 86400000);
      const guestCount = Number(guests);
      if (nights < 1) throw httpError(400, "Choose a check-out date after check-in.");
      if (checkIn < now().toISOString().slice(0, 10)) throw httpError(400, "Choose a check-in date that is today or later.");
      if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > lodge.guests) {
        throw httpError(400, `Choose between 1 and ${lodge.guests} guests.`);
      }
      const subtotal = lodge.price * nights;
      const serviceFee = Math.round(subtotal * 0.1);
      const reservation = {
        id: `res-${randomUUID()}`,
        lodgeId,
        guestEmail: req.user.email,
        guestName: req.user.name,
        checkIn,
        checkOut,
        guests: guestCount,
        nights,
        subtotal,
        serviceFee,
        total: subtotal + serviceFee,
        status: "pending",
        lodgeSnapshot: structuredClone(lodge),
        createdAt: now().toISOString()
      };
      store.reservations.push(reservation);
      res.status(201).json({ ...reservation, lodge });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/reservations", authenticate, requireGuest, (req, res) => {
    res.json(store.reservations
      .filter(item => item.guestEmail === req.user.email)
      .map(item => ({ ...item, lodge: findLodge(item.lodgeId, { includeUnavailable: true }) || item.lodgeSnapshot }))
      .reverse());
  });

  app.delete("/api/reservations", authenticate, requireGuest, (req, res) => {
    const remaining = store.reservations.filter(item => item.guestEmail !== req.user.email);
    const deletedCount = store.reservations.length - remaining.length;
    store.reservations = remaining;
    res.json({ deletedCount });
  });

  app.delete("/api/reservations/:id", authenticate, requireGuest, (req, res) => {
    const index = store.reservations.findIndex(item => item.id === req.params.id && item.guestEmail === req.user.email);
    if (index < 0) return res.status(404).json({ error: "That booking was not found in your account." });
    const [reservation] = store.reservations.splice(index, 1);
    res.json({ deleted: true, id: reservation.id });
  });

  app.patch("/api/reservations/:id/cancel", authenticate, requireGuest, (req, res) => {
    const reservation = store.reservations.find(item => item.id === req.params.id && item.guestEmail === req.user.email);
    if (!reservation) return res.status(404).json({ error: "That booking was not found in your account." });
    if (reservation.status !== "pending") return res.status(409).json({ error: "Only pending booking requests can be cancelled." });
    reservation.status = "cancelled";
    res.json(reservation);
  });

  app.get("/api/admin/reservations", authenticate, requireAdmin, (req, res) => {
    res.json(store.reservations
      .map(item => ({ ...item, lodge: findLodge(item.lodgeId, { includeUnavailable: true }) || item.lodgeSnapshot }))
      .reverse());
  });

  app.patch("/api/admin/reservations/:id/status", authenticate, requireAdmin, (req, res) => {
    const reservation = store.reservations.find(item => item.id === req.params.id);
    if (!reservation) return res.status(404).json({ error: "Booking request not found." });
    if (!reservationStatuses.has(req.body?.status)) {
      return res.status(400).json({ error: "Choose an approved or rejected status." });
    }
    if (reservation.status !== "pending") {
      return res.status(409).json({ error: "Only pending booking requests can be reviewed." });
    }
    reservation.status = req.body.status;
    res.json(reservation);
  });

  app.get("/api/admin/summary", authenticate, requireAdmin, (req, res) => {
    const bookings = store.reservations;
    res.json({
      lodges: store.lodges.length,
      availableLodges: store.lodges.filter(lodge => lodge.status === "available").length,
      unavailableLodges: store.lodges.filter(lodge => lodge.status !== "available").length,
      bookings: bookings.length,
      pendingBookings: bookings.filter(item => item.status === "pending").length,
      approvedBookings: bookings.filter(item => item.status === "approved").length,
      rejectedBookings: bookings.filter(item => item.status === "rejected").length
    });
  });

  app.use((req, res) => res.status(404).json({ error: "API route not found." }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
      return res.status(400).json({ error: "Request body must contain valid JSON." });
    }
    if (error.status === 413) return res.status(413).json({ error: "Request body is too large." });
    sendError(res, error);
  });

  return app;
}
