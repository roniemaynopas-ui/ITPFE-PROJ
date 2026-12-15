import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "../src/app.js";

const server = createApp({
  jwtSecret: "test-secret-that-is-long-enough-for-hmac",
  adminEmail: "admin@example.test",
  adminPassword: "TestPassword123"
}).listen(0);

let baseUrl;
before(async () => {
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));

async function request(path, { token, ...options } = {}) {
  const headers = { ...(options.body ? { "content-type": "application/json" } : {}), ...options.headers };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined
  });
  return { response, body: response.status === 204 ? null : await response.json() };
}

async function registerGuest(email) {
  const registration = await request("/api/auth/register", {
    method: "POST",
    body: { name: email.split("@")[0], email, password: "password123" }
  });
  assert.equal(registration.response.status, 201);
  return registration.body.token;
}

async function createBooking(token) {
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const booking = await request("/api/reservations", {
    method: "POST",
    token,
    body: { lodgeId: "pine-haven", checkIn: today, checkOut: tomorrow, guests: 2 }
  });
  assert.equal(booking.response.status, 201);
  return booking.body;
}

test("health and public lodge routes return seeded available listings", async () => {
  const health = await request("/api/health");
  assert.equal(health.response.status, 200);
  assert.deepEqual(health.body, { status: "ok" });

  const lodges = await request("/api/lodges");
  assert.equal(lodges.response.status, 200);
  assert.equal(lodges.body.length, 6);
  assert.equal(lodges.body[0].id, "pine-haven");
});

test("registration, favorites, and reservation ownership work", async () => {
  const registration = await request("/api/auth/register", {
    method: "POST",
    body: { name: "Guest One", email: "guest@example.test", password: "password123" }
  });
  assert.equal(registration.response.status, 201);
  const token = registration.body.token;

  const favorite = await request("/api/favorites/pine-haven", { method: "PUT", token });
  assert.equal(favorite.response.status, 200);
  assert.equal(favorite.body.favorite, true);

  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const booking = await request("/api/reservations", {
    method: "POST",
    token,
    body: { lodgeId: "pine-haven", checkIn: today, checkOut: tomorrow, guests: 2 }
  });
  assert.equal(booking.response.status, 201);
  assert.equal(booking.body.status, "pending");
  assert.equal(booking.body.total, 4235);

  const canceled = await request(`/api/reservations/${booking.body.id}/cancel`, { method: "PATCH", token });
  assert.equal(canceled.response.status, 200);
  assert.equal(canceled.body.status, "cancelled");
});

test("admin routes reject guests and allow authenticated admin actions", async () => {
  const registration = await request("/api/auth/register", {
    method: "POST",
    body: { name: "Guest Two", email: "guest2@example.test", password: "password123" }
  });
  const denied = await request("/api/admin/summary", { token: registration.body.token });
  assert.equal(denied.response.status, 403);

  const login = await request("/api/auth/login", {
    method: "POST",
    body: { email: "admin@example.test", password: "TestPassword123" }
  });
  assert.equal(login.response.status, 200);
  const summary = await request("/api/admin/summary", { token: login.body.token });
  assert.equal(summary.response.status, 200);
  assert.equal(summary.body.lodges, 6);

  const allLodges = await request("/api/lodges?includeUnavailable=true", { token: login.body.token });
  assert.equal(allLodges.response.status, 200);
  assert.equal(allLodges.body.length, 6);
});

test("invalid booking input and malformed JSON return client errors", async () => {
  const registration = await request("/api/auth/register", {
    method: "POST",
    body: { name: "Guest Three", email: "guest3@example.test", password: "password123" }
  });
  const invalidBooking = await request("/api/reservations", {
    method: "POST",
    token: registration.body.token,
    body: { lodgeId: "pine-haven", checkIn: "not-a-date", checkOut: "also-not-a-date", guests: 2 }
  });
  assert.equal(invalidBooking.response.status, 400);

  const malformed = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{"
  });
  assert.equal(malformed.status, 400);
});

test("guests can delete their own booking of any status, but not another guest's", async () => {
  const firstGuestToken = await registerGuest("delete-one@example.test");
  const secondGuestToken = await registerGuest("keep-one@example.test");
  const firstGuestBooking = await createBooking(firstGuestToken);
  const secondGuestBooking = await createBooking(secondGuestToken);
  const adminLogin = await request("/api/auth/login", {
    method: "POST",
    body: { email: "admin@example.test", password: "TestPassword123" }
  });
  const approved = await request(`/api/admin/reservations/${firstGuestBooking.id}/status`, {
    method: "PATCH",
    token: adminLogin.body.token,
    body: { status: "approved" }
  });
  assert.equal(approved.response.status, 200);

  const forbidden = await request(`/api/reservations/${firstGuestBooking.id}`, {
    method: "DELETE",
    token: secondGuestToken
  });
  assert.equal(forbidden.response.status, 404);

  const deleted = await request(`/api/reservations/${firstGuestBooking.id}`, {
    method: "DELETE",
    token: firstGuestToken
  });
  assert.equal(deleted.response.status, 200);
  assert.deepEqual(deleted.body, { deleted: true, id: firstGuestBooking.id });

  const secondGuestBookings = await request("/api/reservations", { token: secondGuestToken });
  assert.equal(secondGuestBookings.body.length, 1);
  assert.equal(secondGuestBookings.body[0].id, secondGuestBooking.id);
});

test("delete-all removes only the signed-in guest's bookings", async () => {
  const ownerToken = await registerGuest("delete-all@example.test");
  const otherToken = await registerGuest("other-owner@example.test");
  await createBooking(ownerToken);
  await createBooking(ownerToken);
  const otherBooking = await createBooking(otherToken);

  const deleted = await request("/api/reservations", { method: "DELETE", token: ownerToken });
  assert.equal(deleted.response.status, 200);
  assert.deepEqual(deleted.body, { deletedCount: 2 });

  const ownerBookings = await request("/api/reservations", { token: ownerToken });
  const otherBookings = await request("/api/reservations", { token: otherToken });
  assert.equal(ownerBookings.body.length, 0);
  assert.equal(otherBookings.body.length, 1);
  assert.equal(otherBookings.body[0].id, otherBooking.id);
});
