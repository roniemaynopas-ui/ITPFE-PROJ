import { supabase } from "./db/connection.js";

function mapLodge(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    location: row.location || "",
    region: row.region,
    price: Number(row.price),
    rating: Number(row.rating ?? 0),
    reviews: Number(row.reviews ?? 0),
    guests: Number(row.guests),
    bedrooms: Number(row.bedrooms),
    baths: Number(row.baths),
    type: row.type || "Lodge",
    status: row.status || "available",
    coordinates: Array.isArray(row.coordinates) && row.coordinates.length === 2
      ? row.coordinates
      : [null, null],
    city: row.city || "",
    municipality: row.municipality || "",
    province: row.province || "",
    image: row.image || "",
    description: row.description || "",
    amenities: Array.isArray(row.amenities) ? row.amenities : []
  };
}

function mapReservation(row, lodgeById = new Map()) {
  const lodge = (row.lodge_id && lodgeById.get(row.lodge_id)) || row.lodge_snapshot || null;
  return {
    id: row.id,
    lodgeId: row.lodge_id,
    guestEmail: row.guest_email,
    guestName: row.guest_name,
    checkIn: row.check_in,
    checkOut: row.check_out,
    guests: Number(row.guests),
    nights: Number(row.nights),
    subtotal: Number(row.subtotal),
    serviceFee: Number(row.service_fee),
    total: Number(row.total),
    status: row.status,
    lodgeSnapshot: row.lodge_snapshot || null,
    createdAt: row.created_at,
    lodge: lodge ? mapLodge(lodge) : null
  };
}

export default class Model {
  constructor() {
    this.currentUser = null;
    this.ready = false;
  }

  async init() {
    await this.loadCurrentUser();
    this.ready = true;
  }

  async loadCurrentUser() {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw new Error(sessionError.message);
    if (!session?.user) {
      this.currentUser = null;
      return null;
    }

    const authUser = session.user;
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("id, name, email, location, role")
      .eq("id", authUser.id)
      .maybeSingle();

    if (profileError) throw new Error(profileError.message);

    if (profile) {
      this.currentUser = {
        id: profile.id,
        name: profile.name,
        email: profile.email,
        location: profile.location || "",
        role: profile.role || "guest"
      };
      return this.getCurrentUser();
    }

    // Create missing profile row on first sign-in (e.g. after email confirmation)
    const fallbackName = authUser.user_metadata?.name?.trim()
      || authUser.email?.split("@")[0]
      || "Guest";
    const { data: created, error: insertError } = await supabase
      .from("profiles")
      .insert({
        id: authUser.id,
        name: fallbackName,
        email: authUser.email.toLowerCase(),
        location: "",
        role: "guest"
      })
      .select("id, name, email, location, role")
      .single();

    if (insertError) throw new Error(insertError.message);
    this.currentUser = {
      id: created.id,
      name: created.name,
      email: created.email,
      location: created.location || "",
      role: created.role || "guest"
    };
    return this.getCurrentUser();
  }

  getCurrentUser() {
    return this.currentUser ? { ...this.currentUser } : null;
  }

  requireRole(role) {
    const user = this.currentUser;
    if (!user || user.role !== role) {
      throw new Error(role === "admin"
        ? "Unauthorized access. An admin account is required."
        : "This action is only available to guest accounts.");
    }
    return user;
  }

  requireAdmin() {
    return this.requireRole("admin");
  }

  requireGuest() {
    return this.requireRole("guest");
  }

  async getLodges({ includeUnavailable = false, status = null } = {}) {
    if (includeUnavailable) this.requireAdmin();
    let query = supabase
      .from("lodges")
      .select("*")
      .order("created_at", { ascending: true });

    if (status) {
      query = query.eq("status", status);
    } else if (!includeUnavailable) {
      query = query.eq("status", "available");
    }

    const { data, error } = await query;
    if (error) throw new Error(error.message);
    return (data || []).map(mapLodge);
  }

  async getLodge(id, { includeUnavailable = false } = {}) {
    if (!id) return null;
    if (includeUnavailable) this.requireAdmin();

    let query = supabase
      .from("lodges")
      .select("*")
      .eq("id", id);

    if (!includeUnavailable) {
      query = query.eq("status", "available");
    }

    const { data, error } = await query.maybeSingle();
    if (error) throw new Error(error.message);
    return mapLodge(data);
  }

  async register({ name, email, password }) {
    const normalizedEmail = (email || "").trim().toLowerCase();
    if (!name?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || (password || "").length < 6) {
      throw new Error("Enter a name, valid email address, and password with at least 6 characters.");
    }

    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: { data: { name: name.trim() } }
    });
    if (error) throw new Error(error.message);

    if (!data.session) {
      throw new Error("Account created! Please check your email to confirm your address before signing in.");
    }

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .upsert({
        id: data.user.id,
        name: name.trim(),
        email: normalizedEmail,
        location: "",
        role: "guest"
      })
      .select("id, name, email, location, role")
      .single();

    if (profileError) throw new Error(profileError.message);

    this.currentUser = {
      id: profile.id,
      name: profile.name,
      email: profile.email,
      location: profile.location || "",
      role: profile.role || "guest"
    };
    return this.getCurrentUser();
  }

  async login({ email, password }) {
    const normalizedEmail = (email || "").trim().toLowerCase();
    if (!normalizedEmail || !password) {
      throw new Error("Enter your email and password.");
    }

    const { error } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password
    });
    if (error) {
      throw new Error("The email or password is incorrect.");
    }

    return await this.loadCurrentUser();
  }

  async logout() {
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(error.message);
    this.currentUser = null;
  }

  async updateProfile({ name, location }) {
    const user = this.currentUser;
    if (!user) throw new Error("Please sign in to update your profile.");
    if (!name?.trim()) throw new Error("Enter a name for your profile.");

    const { data, error } = await supabase
      .from("profiles")
      .update({
        name: name.trim(),
        location: (location || "").trim()
      })
      .eq("id", user.id)
      .select("id, name, email, location, role")
      .single();

    if (error) throw new Error(error.message);
    this.currentUser = {
      id: data.id,
      name: data.name,
      email: data.email,
      location: data.location || "",
      role: data.role || "guest"
    };
    return this.getCurrentUser();
  }

  async getFavorites() {
    const user = this.currentUser;
    if (!user || user.role !== "guest") return [];

    const { data, error } = await supabase
      .from("favorites")
      .select("lodge_id, lodges(*)")
      .eq("user_id", user.id);

    if (error) throw new Error(error.message);
    return (data || [])
      .map(row => row.lodges)
      .filter(lodge => lodge && lodge.status === "available")
      .map(mapLodge);
  }

  async isFavorite(lodgeId) {
    const user = this.currentUser;
    if (!user || !lodgeId) return false;

    const { data, error } = await supabase
      .from("favorites")
      .select("lodge_id")
      .eq("user_id", user.id)
      .eq("lodge_id", lodgeId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    return Boolean(data);
  }

  async toggleFavorite(lodgeId) {
    const user = this.requireGuest();
    const lodge = await this.getLodge(lodgeId);
    if (!lodge) throw new Error("This lodge is not available.");

    const alreadyFavorite = await this.isFavorite(lodgeId);
    if (alreadyFavorite) {
      const { error } = await supabase
        .from("favorites")
        .delete()
        .eq("user_id", user.id)
        .eq("lodge_id", lodgeId);
      if (error) throw new Error(error.message);
      return false;
    }

    const { error } = await supabase
      .from("favorites")
      .insert({ user_id: user.id, lodge_id: lodgeId });
    if (error) throw new Error(error.message);
    return true;
  }

  async createReservation({ lodgeId, checkIn, checkOut, guests }) {
    const account = this.requireGuest();
    const lodge = await this.getLodge(lodgeId);
    if (!lodge) throw new Error("This lodge is no longer available.");

    const start = new Date(`${checkIn}T00:00:00Z`);
    const end = new Date(`${checkOut}T00:00:00Z`);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())
      || start.toISOString().slice(0, 10) !== checkIn
      || end.toISOString().slice(0, 10) !== checkOut) {
      throw new Error("Choose valid check-in and check-out dates.");
    }

    const nights = Math.round((end - start) / 86400000);
    const guestCount = Number(guests);
    if (!Number.isInteger(nights) || nights < 1) {
      throw new Error("Choose a check-out date after check-in.");
    }
    if (checkIn < new Date().toISOString().slice(0, 10)) {
      throw new Error("Choose a check-in date that is today or later.");
    }
    if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > lodge.guests) {
      throw new Error(`Choose between 1 and ${lodge.guests} guests.`);
    }

    const subtotal = lodge.price * nights;
    const serviceFee = Math.round(subtotal * 0.1);
    const total = subtotal + serviceFee;

    const { data, error } = await supabase
      .from("reservations")
      .insert({
        lodge_id: lodgeId,
        user_id: account.id,
        guest_email: account.email,
        guest_name: account.name,
        check_in: checkIn,
        check_out: checkOut,
        guests: guestCount,
        nights,
        subtotal,
        service_fee: serviceFee,
        total,
        status: "pending",
        lodge_snapshot: lodge
      })
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return mapReservation(data, new Map([[lodge.id, lodge]]));
  }

  async getReservations() {
    const user = this.requireGuest();
    const [{ data: reservations, error: resError }, { data: lodges, error: lodgeError }] = await Promise.all([
      supabase
        .from("reservations")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false }),
      supabase.from("lodges").select("*")
    ]);

    if (resError) throw new Error(resError.message);
    if (lodgeError) throw new Error(lodgeError.message);

    const lodgeById = new Map((lodges || []).map(lodge => [lodge.id, lodge]));
    return (reservations || []).map(row => mapReservation(row, lodgeById));
  }

  async cancelReservation(reservationId) {
    const user = this.requireGuest();
    const { data: existing, error: fetchError } = await supabase
      .from("reservations")
      .select("*")
      .eq("id", reservationId)
      .eq("user_id", user.id)
      .maybeSingle();

    if (fetchError) throw new Error(fetchError.message);
    if (!existing) throw new Error("That booking was not found in your account.");
    if (existing.status !== "pending") throw new Error("Only pending booking requests can be cancelled.");

    const { data, error } = await supabase
      .from("reservations")
      .update({ status: "cancelled" })
      .eq("id", reservationId)
      .eq("user_id", user.id)
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return mapReservation(data);
  }

  async deleteReservation(reservationId) {
    const user = this.requireGuest();
    const { data, error } = await supabase
      .from("reservations")
      .delete()
      .eq("id", reservationId)
      .eq("user_id", user.id)
      .select("*")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) throw new Error("That booking was not found in your account.");
    return mapReservation(data);
  }

  async deleteAllReservations() {
    const user = this.requireGuest();
    const { data, error } = await supabase
      .from("reservations")
      .delete()
      .eq("user_id", user.id)
      .select("id");

    if (error) throw new Error(error.message);
    return (data || []).length;
  }

  async getAdminSummary() {
    this.requireAdmin();
    const [{ data: lodges, error: lodgeError }, { data: bookings, error: bookingError }] = await Promise.all([
      supabase.from("lodges").select("status"),
      supabase.from("reservations").select("status")
    ]);

    if (lodgeError) throw new Error(lodgeError.message);
    if (bookingError) throw new Error(bookingError.message);

    const lodgeRows = lodges || [];
    const bookingRows = bookings || [];
    return {
      lodges: lodgeRows.length,
      availableLodges: lodgeRows.filter(lodge => lodge.status === "available").length,
      unavailableLodges: lodgeRows.filter(lodge => lodge.status !== "available").length,
      bookings: bookingRows.length,
      pendingBookings: bookingRows.filter(item => item.status === "pending").length,
      approvedBookings: bookingRows.filter(item => item.status === "approved").length,
      rejectedBookings: bookingRows.filter(item => item.status === "rejected").length
    };
  }

  async getAllReservations() {
    this.requireAdmin();
    const [{ data: reservations, error: resError }, { data: lodges, error: lodgeError }] = await Promise.all([
      supabase
        .from("reservations")
        .select("*")
        .order("created_at", { ascending: false }),
      supabase.from("lodges").select("*")
    ]);

    if (resError) throw new Error(resError.message);
    if (lodgeError) throw new Error(lodgeError.message);

    const lodgeById = new Map((lodges || []).map(lodge => [lodge.id, lodge]));
    return (reservations || []).map(row => mapReservation(row, lodgeById));
  }

  async updateReservationStatus(reservationId, status) {
    this.requireAdmin();
    if (!["approved", "rejected"].includes(status)) {
      throw new Error("Choose an approved or rejected status.");
    }

    const { data: existing, error: fetchError } = await supabase
      .from("reservations")
      .select("*")
      .eq("id", reservationId)
      .maybeSingle();

    if (fetchError) throw new Error(fetchError.message);
    if (!existing) throw new Error("Booking request not found.");
    if (existing.status !== "pending") throw new Error("Only pending booking requests can be reviewed.");

    const { data, error } = await supabase
      .from("reservations")
      .update({ status })
      .eq("id", reservationId)
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return mapReservation(data);
  }

  validateLodge(values) {
    const price = Number(values.price);
    const guests = Number(values.guests);
    const bedrooms = Number(values.bedrooms);
    const baths = Number(values.baths);
    const latitude = Number(values.latitude);
    const longitude = Number(values.longitude);

    if (!values.name?.trim() || !values.description?.trim() || !values.image?.trim()
      || !values.city?.trim() || !values.municipality?.trim() || !values.province?.trim()) {
      throw new Error("Complete the lodge name, description, photo, and location fields.");
    }
    if (!Number.isFinite(price) || price < 1 || !Number.isInteger(guests) || guests < 1
      || !Number.isInteger(bedrooms) || bedrooms < 1 || !Number.isInteger(baths) || baths < 1) {
      throw new Error("Enter a valid nightly price, guest capacity, bedroom count, and bathroom count.");
    }
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
      || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      throw new Error("Enter valid map coordinates.");
    }
    if (!["available", "fully_booked", "unavailable"].includes(values.status)) {
      throw new Error("Choose Available, Fully Booked, or Unavailable.");
    }
    if (!["Luzon", "Visayas & Islands"].includes(values.region)) {
      throw new Error("Choose a valid region.");
    }

    return {
      name: values.name.trim(),
      description: values.description.trim(),
      location: `${values.city.trim()}, ${values.province.trim()}`,
      region: values.region,
      city: values.city.trim(),
      municipality: values.municipality.trim(),
      province: values.province.trim(),
      price,
      guests,
      bedrooms,
      baths,
      type: values.type?.trim() || "Lodge",
      status: values.status,
      image: values.image.trim(),
      coordinates: [latitude, longitude],
      amenities: String(values.amenities || "").split(",").map(item => item.trim()).filter(Boolean)
    };
  }

  async addLodge(values) {
    this.requireAdmin();
    const lodge = this.validateLodge(values);
    lodge.id = `lodge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    lodge.rating = 0;
    lodge.reviews = 0;

    const { data, error } = await supabase
      .from("lodges")
      .insert(lodge)
      .select("*")
      .single();

    if (error) throw new Error(error.message);
    return mapLodge(data);
  }

  async updateLodge(id, values) {
    this.requireAdmin();
    const validated = this.validateLodge(values);

    const { data, error } = await supabase
      .from("lodges")
      .update(validated)
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) throw new Error("Lodge listing not found.");
    return mapLodge(data);
  }

  async deleteLodge(id) {
    this.requireAdmin();
    const { data, error } = await supabase
      .from("lodges")
      .delete()
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) throw new Error("Lodge listing not found.");
  }

  async updateLodgeLocation(id, { city, municipality, province, latitude, longitude }) {
    this.requireAdmin();
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (!city?.trim() || !municipality?.trim() || !province?.trim()
      || !Number.isFinite(lat) || lat < -90 || lat > 90
      || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      throw new Error("Enter a complete address and valid latitude and longitude.");
    }

    const cleanCity = city.trim();
    const cleanMunicipality = municipality.trim();
    const cleanProvince = province.trim();

    const { data, error } = await supabase
      .from("lodges")
      .update({
        city: cleanCity,
        municipality: cleanMunicipality,
        province: cleanProvince,
        location: `${cleanCity}, ${cleanProvince}`,
        coordinates: [lat, lng]
      })
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) throw new Error("Lodge listing not found.");
    return mapLodge(data);
  }

  async removeLodgeLocation(id) {
    this.requireAdmin();
    const { data, error } = await supabase
      .from("lodges")
      .update({
        city: "",
        municipality: "",
        province: "",
        location: "",
        coordinates: [null, null]
      })
      .eq("id", id)
      .select("id")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) throw new Error("Lodge listing not found.");
  }

  async updateLodgeAvailability(id, status) {
    this.requireAdmin();
    if (!["available", "fully_booked", "unavailable"].includes(status)) {
      throw new Error("Choose Available, Fully Booked, or Unavailable.");
    }

    const { data, error } = await supabase
      .from("lodges")
      .update({ status })
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) throw new Error("Lodge listing not found.");
    return mapLodge(data);
  }
}
