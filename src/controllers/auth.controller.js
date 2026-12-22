import { pool } from "../db/connection.js";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.SECRET_JWT_SEED;


export const registerUser = async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const { name, password, roles, status, otp } = req.body;
  let connection;
  try {
    if (!email || !name || !password || !roles || status === undefined || !/^\d{6}$/.test(String(otp || ""))) {
      return res.status(400).json({ message: "Todos los campos son obligatorios" });
    }

    if (!Array.isArray(roles)) {
      return res.status(400).json({ message: "roles debe ser un array" });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [existing] = await connection.query("SELECT id FROM users WHERE email = ? FOR UPDATE", [email]);
    if (existing.length > 0) {
      await connection.rollback();
      return res.status(400).json({ message: "El usuario ya existe" });
    }

    const [otpRows] = await connection.query(
      `SELECT id FROM otps
       WHERE email = ? AND purpose = 'register' AND otp = ?
         AND verified_at IS NOT NULL AND expires_at > NOW()
       FOR UPDATE`,
      [email, otp]
    );
    if (otpRows.length === 0) {
      await connection.rollback();
      return res.status(400).json({ message: "Verifica un código OTP válido antes de registrarte" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const [result] = await connection.query(
      "INSERT INTO users (email, name, password, roles, status) VALUES (?, ?, ?, ?, ?)",
      [email, name, hashedPassword, JSON.stringify(roles), status ? 'active' : 'inactive']
    );

    await connection.query("DELETE FROM otps WHERE id = ?", [otpRows[0].id]);
    const [rows] = await connection.query("SELECT * FROM users WHERE id = ?", [result.insertId]);
    const user = rows[0];
    await connection.commit();

    const parsedRoles = user.roles;

    // 🔑 Generar token JWT inmediatamente
    const token = jwt.sign(
      { id: user.id, email: user.email, roles: parsedRoles },
      JWT_SECRET,
      { expiresIn: "2h" }
    );

    // Respuesta con token y usuario
    res.status(201).json({
      message: "Usuario creado correctamente",
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        roles: parsedRoles,
        status: user.status,
      },
    });

  } catch (error) {
    if (connection) await connection.rollback();
    console.error(error);
    res.status(500).json({ message: "Error al registrar usuario" });
  } finally {
    connection?.release();
  }
};

export const resetPasswordWithOTP = async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const { newPassword } = req.body;
  let connection;

  if (!email || typeof newPassword !== "string" || newPassword.length < 6) {
    return res.status(400).json({ message: "Email y una contraseña de al menos 6 caracteres son obligatorios" });
  }

  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [otpRows] = await connection.query(
      `SELECT id FROM otps
       WHERE email = ? AND purpose = 'password_reset'
         AND verified_at IS NOT NULL AND expires_at > NOW()
       FOR UPDATE`,
      [email]
    );
    if (otpRows.length === 0) {
      await connection.rollback();
      return res.status(400).json({ message: "Verifica un código OTP vigente antes de cambiar la contraseña" });
    }

    const [userRows] = await connection.query("SELECT id FROM users WHERE email = ? FOR UPDATE", [email]);
    if (userRows.length === 0) {
      await connection.query("DELETE FROM otps WHERE id = ?", [otpRows[0].id]);
      await connection.commit();
      return res.json({ message: "Si la cuenta existe, la contraseña fue actualizada" });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await connection.query("UPDATE users SET password = ? WHERE id = ?", [hashedPassword, userRows[0].id]);
    await connection.query("DELETE FROM otps WHERE id = ?", [otpRows[0].id]);
    await connection.commit();
    return res.json({ message: "Si la cuenta existe, la contraseña fue actualizada" });
  } catch (error) {
    if (connection) await connection.rollback();
    console.error(error);
    return res.status(500).json({ message: "Error al recuperar la contraseña" });
  } finally {
    connection?.release();
  }
};

export const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Buscar usuario por email
    const [rows] = await pool.query("SELECT * FROM users WHERE email = ?", [email]);
    if (rows.length === 0) {
      return res.status(404).json({ message: "Usuario no encontrado" });
    }

    const user = rows[0];

    // Verificar contraseña
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({ message: "Credenciales incorrectas" });
    }

    // Ya no necesitamos parsear roles, MySQL devuelve un array
    const parsedRoles = user.roles;

    // Generar token JWT
    const token = jwt.sign(
      { id: user.id, email: user.email, roles: parsedRoles },
      JWT_SECRET,
      { expiresIn: "2h" }
    );

    // Respuesta
    res.json({
      message: "Login exitoso",
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        roles: parsedRoles,
        status: user.status,
      },
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Error al iniciar sesión" });
  }
};

export const changePassword = async (req, res) => {
  try {
    const { userId, currentPassword, newPassword } = req.body;

    if (!userId || !currentPassword || !newPassword) {
      return res.status(400).json({ message: "Todos los campos son obligatorios" });
    }

    // Obtener datos del usuario
    const [rows] = await pool.query("SELECT * FROM users WHERE id = ?", [userId]);
    if (rows.length === 0) {
      return res.status(404).json({ message: "Usuario no encontrado" });
    }

    const user = rows[0];

    if (user.email === process.env.DEMO_EMAIL) {
      return res.status(403).json({
        message: "La cuenta demo no puede cambiar la contraseña",
      });
    }

    // Validar contraseña actual
    const passwordMatch = await bcrypt.compare(currentPassword, user.password);
    if (!passwordMatch) {
      return res.status(400).json({ message: "La contraseña actual no es correcta" });
    }

    // Crear nueva contraseña
    const hashedPassword = await bcrypt.hash(newPassword, 10);

    await pool.query("UPDATE users SET password = ? WHERE id = ?", [
      hashedPassword,
      userId,
    ]);

    res.json({ message: "Contraseña actualizada correctamente" });

  } catch (error) {
    console.error(error);
    res.status(500).json({ message: "Error al actualizar contraseña" });
  }
};

export const updateUserProfile = async (req, res) => {
  try {
    const { userId, name, email } = req.body;

    if (!userId || !name || !email) {
      return res.status(400).json({
        message: "Todos los campos son obligatorios",
      });
    }

    // Obtener usuario actual
    const [rows] = await pool.query(
      "SELECT id, email FROM users WHERE id = ?",
      [userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        message: "Usuario no encontrado",
      });
    }

    const user = rows[0];

    // 🔒 Bloqueo para cuenta demo
    if (
      user.email.toLowerCase() === process.env.DEMO_EMAIL?.toLowerCase()
    ) {
      return res.status(403).json({
        message: "La cuenta demo no puede modificar su perfil",
      });
    }

    // Verificar si el email ya está en uso por otro usuario
    const [existing] = await pool.query(
      "SELECT id FROM users WHERE email = ? AND id <> ?",
      [email, userId]
    );

    if (existing.length > 0) {
      return res.status(400).json({
        message: "El email ya está en uso por otro usuario",
      });
    }

    // Actualizar usuario
    await pool.query(
      "UPDATE users SET name = ?, email = ? WHERE id = ?",
      [name, email, userId]
    );

    // Obtener datos actualizados
    const [updatedRows] = await pool.query(
      "SELECT id, name, email FROM users WHERE id = ?",
      [userId]
    );

    res.json({
      message: "Perfil actualizado correctamente",
      user: updatedRows[0],
    });

  } catch (error) {
    console.error(error);
    res.status(500).json({
      message: "Error al actualizar perfil",
    });
  }
};