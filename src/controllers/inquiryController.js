const { query } = require("../utils/db");
const cache = require("../utils/cache");

const CACHE_KEY = "inquiries:all";

async function listInquiries(req, res) {
  try {
    const cached = cache.get(CACHE_KEY);
    if (cached) {
      return res.json({ success: true, cached: true, inquiries: cached });
    }

    const result = await query("SELECT * FROM inquiries ORDER BY created_at DESC");
    cache.set(CACHE_KEY, result.rows, 60000);
    return res.json({ success: true, cached: false, inquiries: result.rows });
  } catch (err) {
    console.error("List Inquiries Error:", err);
    return res.status(500).json({ success: false, error: "Failed to retrieve inquiries." });
  }
}

async function createInquiry(req, res) {
  const { name, phone, email, department, message } = req.body || {};

  if (!name || !phone || !email || !department || !message) {
    return res.status(400).json({ success: false, error: "All fields are required." });
  }

  try {
    const result = await query(
      `INSERT INTO inquiries (name, phone, email, department, message)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [name.trim(), phone.trim(), email.trim(), department.trim(), message.trim()]
    );

    cache.del(CACHE_KEY);
    return res.status(201).json({
      success: true,
      message: "Inquiry submitted successfully!",
      inquiry: result.rows[0],
    });
  } catch (err) {
    console.error("Create Inquiry Error:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to submit inquiry." });
  }
}

async function deleteInquiry(req, res) {
  const { id } = req.params;
  if (!id) {
    return res.status(400).json({ success: false, error: "Inquiry ID is required." });
  }

  try {
    const result = await query("DELETE FROM inquiries WHERE id = $1 RETURNING *", [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Inquiry not found." });
    }
    cache.del(CACHE_KEY);
    return res.json({ success: true, message: "Inquiry deleted successfully!", deletedInquiry: result.rows[0] });
  } catch (err) {
    console.error("Delete Inquiry Error:", err);
    return res.status(500).json({ success: false, error: "Failed to delete inquiry." });
  }
}

module.exports = { listInquiries, createInquiry, deleteInquiry };

