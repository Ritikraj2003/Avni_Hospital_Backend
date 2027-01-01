const jwt = require("jsonwebtoken");
const { query } = require("../utils/db");
const { JWT_SECRET } = require("../middleware/auth");

async function login(req, res) {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ success: false, error: "Email and password are required." });
    }

    const result = await query(
      `SELECT u.id, u.name, u.email, u.password, u.role, u.role_id, u.is_superadmin, u.is_active,
              COALESCE(r.name, u.role, 'Staff') AS role_name,
              COALESCE(
                (SELECT json_agg(p.key)
                 FROM role_permissions rp
                 JOIN permissions p ON p.id = rp.permission_id
                 WHERE rp.role_id = u.role_id),
                '[]'::json
              ) AS permissions
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       WHERE LOWER(u.email) = $1
       LIMIT 1`,
      [email.trim().toLowerCase()]
    );

    if (result.rows.length === 0 || result.rows[0].password !== password) {
      return res.status(401).json({ success: false, error: "Invalid email or password." });
    }

    const user = result.rows[0];
    if (user.is_active === false) {
      return res.status(403).json({ success: false, error: "Account is disabled. Contact administrator." });
    }

    await query("UPDATE users SET last_login_at = NOW() WHERE id = $1", [user.id]);

    const permissions = Array.isArray(user.permissions) ? user.permissions : [];
    const tokenPayload = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role_name,
      role_id: user.role_id,
      is_superadmin: user.is_superadmin === true,
      permissions,
    };

    const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: "7d" });

    return res.json({
      success: true,
      token,
      user: tokenPayload,
    });
  } catch (err) {
    console.error("Login Error:", err);
    return res.status(500).json({ success: false, error: "Internal Server Error" });
  }
}

module.exports = { login };
