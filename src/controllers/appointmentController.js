const { query } = require("../utils/db");
const cache = require("../utils/cache");
const { sendAppointmentEmail } = require("../utils/email");

const CACHE_KEY = "appointments:all";

async function listAppointments(req, res) {
  try {
    const cached = cache.get(CACHE_KEY);
    if (cached) {
      return res.json({ success: true, cached: true, appointments: cached });
    }

    const result = await query("SELECT * FROM appointments ORDER BY created_at DESC");
    cache.set(CACHE_KEY, result.rows, 60000);
    return res.json({ success: true, cached: false, appointments: result.rows });
  } catch (err) {
    console.error("List Appointments Error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch appointments." });
  }
}

async function createAppointment(req, res) {
  const { name, phone, email, dept, doctor, date, time, message } = req.body || {};

  if (!name || !phone || !dept || !doctor || !date || !time) {
    return res.status(400).json({ success: false, error: "Missing required fields." });
  }

  try {
    const cleanEmail = email && email.trim() !== "" ? email.trim() : null;
    const result = await query(
      `INSERT INTO appointments (name, phone, email, dept, doctor, date, time, message)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [name.trim(), phone.trim(), cleanEmail, dept.trim(), doctor.trim(), date.trim(), time.trim(), message || null]
    );

    const booking = result.rows[0];
    cache.del(CACHE_KEY);

    // Await email dispatch on serverless so Vercel doesn't freeze before SMTP finishes
    try {
      await sendAppointmentEmail(booking);
    } catch (err) {
      console.error("Email error:", err.message);
    }

    return res.status(201).json({
      success: true,
      message: "Appointment booked successfully!",
      booking,
    });
  } catch (err) {
    console.error("Create Appointment Error:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to process appointment." });
  }
}

async function updateAppointmentStatus(req, res) {
  const { id } = req.params;
  const { status } = req.body || {};
  if (!id || !status) {
    return res.status(400).json({ success: false, error: "ID and status are required." });
  }

  try {
    const result = await query("UPDATE appointments SET status = $1 WHERE id = $2 RETURNING *", [status, id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Appointment not found." });
    }
    cache.del(CACHE_KEY);
    return res.json({ success: true, booking: result.rows[0] });
  } catch (err) {
    console.error("Update Appointment Error:", err);
    return res.status(500).json({ success: false, error: "Failed to update appointment." });
  }
}

async function deleteAppointment(req, res) {
  const { id } = req.params;
  if (!id) {
    return res.status(400).json({ success: false, error: "Appointment ID is required." });
  }

  try {
    const result = await query("DELETE FROM appointments WHERE id = $1 RETURNING *", [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Appointment not found." });
    }
    cache.del(CACHE_KEY);
    return res.json({ success: true, message: "Appointment deleted successfully!", deletedBooking: result.rows[0] });
  } catch (err) {
    console.error("Delete Appointment Error:", err);
    return res.status(500).json({ success: false, error: "Failed to delete appointment." });
  }
}

module.exports = { listAppointments, createAppointment, updateAppointmentStatus, deleteAppointment };

