const { query } = require("../utils/db");
const { sendUserWelcomeEmail } = require("../utils/email");

async function listPermissions(req, res) {
  try {
    const result = await query("SELECT * FROM permissions ORDER BY module ASC, id ASC");
    return res.json({ success: true, permissions: result.rows });
  } catch (err) {
    console.error("List Permissions Error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch permissions." });
  }
}

async function createPermission(req, res) {
  const { key, label, module } = req.body || {};
  if (!key || !label || !module) {
    return res.status(400).json({ success: false, error: "key, label, and module are required." });
  }
  try {
    const result = await query(
      `INSERT INTO permissions (key, label, module) VALUES ($1, $2, $3) RETURNING *`,
      [key.trim().toLowerCase(), label.trim(), module.trim().toLowerCase()]
    );
    return res.status(201).json({ success: true, permission: result.rows[0] });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message || "Failed to create permission." });
  }
}

async function listRoles(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = (page - 1) * limit;
    const search = (req.query.search || "").trim();

    const params = [];
    let whereClause = "";
    if (search) {
      params.push(`%${search}%`);
      whereClause = "WHERE r.name ILIKE $1 OR COALESCE(r.description, '') ILIKE $1";
    }

    const countRes = await query(`SELECT COUNT(*)::int AS total FROM roles r ${whereClause}`, params);
    const total = countRes.rows[0]?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const rolesRes = await query(
      `SELECT r.*,
              (SELECT COUNT(*)::int FROM users u WHERE u.role_id = r.id) AS users_count,
              COALESCE(
                (SELECT json_agg(rp.permission_id)
                 FROM role_permissions rp
                 WHERE rp.role_id = r.id),
                '[]'::json
              ) AS permission_ids,
              COALESCE(
                (SELECT json_agg(p.key)
                 FROM role_permissions rp
                 JOIN permissions p ON p.id = rp.permission_id
                 WHERE rp.role_id = r.id),
                '[]'::json
              ) AS permissions
       FROM roles r
       ${whereClause}
       ORDER BY r.id ASC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );
    const permsRes = await query("SELECT * FROM permissions ORDER BY module ASC, id ASC");
    return res.json({
      success: true,
      roles: rolesRes.rows,
      permissions: permsRes.rows,
      total,
      page,
      limit,
      totalPages,
    });
  } catch (err) {
    console.error("List Roles Error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch roles." });
  }
}

async function createRole(req, res) {
  const { name, description, permission_ids, is_active } = req.body || {};
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, error: "Role name is required." });
  }

  try {
    const roleRes = await query(
      `INSERT INTO roles (name, description, is_active, updated_at)
       VALUES ($1, $2, $3, NOW())
       RETURNING *`,
      [name.trim(), (description || "").trim(), is_active !== false]
    );
    const role = roleRes.rows[0];
    const permIds = Array.isArray(permission_ids) ? permission_ids : [];
    for (const pid of permIds) {
      await query(
        `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [role.id, pid]
      );
    }
    return res.status(201).json({ success: true, role });
  } catch (err) {
    console.error("Create Role Error:", err);
    return res.status(400).json({ success: false, error: err.message || "Failed to create role." });
  }
}

async function updateRole(req, res) {
  const { id } = req.params;
  const { name, description, permission_ids, is_active } = req.body || {};
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, error: "Role name is required." });
  }

  try {
    const roleRes = await query(
      `UPDATE roles
       SET name = $1, description = $2, is_active = $3, updated_at = NOW()
       WHERE id = $4
       RETURNING *`,
      [name.trim(), (description || "").trim(), is_active !== false, id]
    );
    if (roleRes.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Role not found." });
    }

    if (Array.isArray(permission_ids)) {
      await query("DELETE FROM role_permissions WHERE role_id = $1", [id]);
      for (const pid of permission_ids) {
        await query(
          `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [id, pid]
        );
      }
    }

    await query("UPDATE users SET role = $1 WHERE role_id = $2", [name.trim(), id]);
    return res.json({ success: true, role: roleRes.rows[0] });
  } catch (err) {
    console.error("Update Role Error:", err);
    return res.status(400).json({ success: false, error: err.message || "Failed to update role." });
  }
}

async function deleteRole(req, res) {
  const { id } = req.params;
  try {
    const check = await query("SELECT name FROM roles WHERE id = $1 LIMIT 1", [id]);
    if (check.rows.length === 0) {
      return res.status(404).json({ success: false, error: "Role not found." });
    }
    if ((check.rows[0].name || "").toLowerCase() === "admin") {
      return res.status(400).json({ success: false, error: "Primary Admin role cannot be deleted." });
    }
    await query("DELETE FROM roles WHERE id = $1", [id]);
    return res.json({ success: true, message: "Role deleted successfully." });
  } catch (err) {
    console.error("Delete Role Error:", err);
    return res.status(500).json({ success: false, error: "Failed to delete role." });
  }
}

async function listUsers(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const offset = (page - 1) * limit;
    const search = (req.query.search || "").trim();

    const params = [];
    let whereClause = "";
    if (search) {
      params.push(`%${search}%`);
      whereClause = "WHERE u.name ILIKE $1 OR u.email ILIKE $1 OR COALESCE(u.phone, '') ILIKE $1";
    }

    const countRes = await query(`SELECT COUNT(*)::int AS total FROM users u ${whereClause}`, params);
    const total = countRes.rows[0]?.total || 0;
    const totalPages = Math.max(1, Math.ceil(total / limit));

    const dataRes = await query(
      `SELECT u.id, u.name, u.email, u.phone, u.role, u.role_id, u.is_superadmin, u.is_active, u.last_login_at, u.created_at,
              COALESCE(r.name, u.role) AS role_name
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       ${whereClause}
       ORDER BY u.id DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    return res.json({
      success: true,
      users: dataRes.rows,
      total,
      page,
      limit,
      totalPages,
    });
  } catch (err) {
    console.error("List Users Error:", err);
    return res.status(500).json({ success: false, error: "Failed to fetch users." });
  }
}

async function createUser(req, res) {
  const { name, email, phone, password, role_id, is_superadmin, is_active } = req.body || {};
  if (!name || !email || !password) {
    return res.status(400).json({ success: false, error: "Name, email, and password are required." });
  }

  try {
    let roleName = "Staff";
    if (role_id) {
      const r = await query("SELECT name FROM roles WHERE id = $1 LIMIT 1", [role_id]);
      if (r.rows.length) roleName = r.rows[0].name;
    }

    const cleanEmail = email.trim().toLowerCase();
    const superFlag = is_superadmin === true;

    const result = await query(
      `INSERT INTO users (name, email, phone, password, role, role_id, is_superadmin, is_active, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
       RETURNING id, name, email, phone, role, role_id, is_superadmin, is_active, created_at`,
      [
        name.trim(),
        cleanEmail,
        (phone || "").trim() || null,
        password,
        roleName,
        role_id || null,
        superFlag,
        is_active !== false,
      ]
    );

    const createdUser = result.rows[0];

    // Await email on serverless (Vercel freezes container right after res.json)
    let emailSent = false;
    try {
      const info = await sendUserWelcomeEmail({
        name: createdUser.name,
        email: createdUser.email,
        password,
        roleName,
        isSuperadmin: superFlag,
      });
      emailSent = Boolean(info);
    } catch (err) {
      console.error("Welcome email error:", err.message);
    }

    return res.status(201).json({ success: true, emailSent, user: createdUser });
  } catch (err) {
    console.error("Create User Error:", err);
    return res.status(400).json({ success: false, error: err.message || "Failed to create user." });
  }
}

async function updateUser(req, res) {
  const { id } = req.params;
  const { name, email, phone, password, role_id, is_superadmin, is_active } = req.body || {};
  if (!name || !email) {
    return res.status(400).json({ success: false, error: "Name and email are required." });
  }

  try {
    let roleName = "Staff";
    if (role_id) {
      const r = await query("SELECT name FROM roles WHERE id = $1 LIMIT 1", [role_id]);
      if (r.rows.length) roleName = r.rows[0].name;
    }

    const updates = [
      name.trim(),
      email.trim().toLowerCase(),
      (phone || "").trim() || null,
      roleName,
      role_id || null,
      is_superadmin === true,
      is_active !== false,
    ];

    let sql = `UPDATE users
               SET name = $1, email = $2, phone = $3, role = $4, role_id = $5, is_superadmin = $6, is_active = $7, updated_at = NOW()`;
    if (password && password.trim()) {
      updates.push(password);
      sql += `, password = $${updates.length}`;
    }
    updates.push(id);
    sql += ` WHERE id = $${updates.length} RETURNING id, name, email, phone, role, role_id, is_superadmin, is_active, created_at`;

    const result = await query(sql, updates);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "User not found." });
    }
    return res.json({ success: true, user: result.rows[0] });
  } catch (err) {
    console.error("Update User Error:", err);
    return res.status(400).json({ success: false, error: err.message || "Failed to update user." });
  }
}

async function deleteUser(req, res) {
  const { id } = req.params;
  if (Number(id) === Number(req.user?.id)) {
    return res.status(400).json({ success: false, error: "You cannot delete your own logged-in account." });
  }
  try {
    const result = await query("DELETE FROM users WHERE id = $1 RETURNING id", [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, error: "User not found." });
    }
    return res.json({ success: true, message: "User deleted successfully." });
  } catch (err) {
    console.error("Delete User Error:", err);
    return res.status(500).json({ success: false, error: "Failed to delete user." });
  }
}

module.exports = {
  listPermissions,
  createPermission,
  listRoles,
  createRole,
  updateRole,
  deleteRole,
  listUsers,
  createUser,
  updateUser,
  deleteUser,
};
