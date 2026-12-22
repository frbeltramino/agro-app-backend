import { pool } from "../db/connection.js";

// Verificar OTP
export const verifyOTP = async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const { otp, purpose } = req.body;
  const validPurposes = ["register", "password_reset"];

  if (!email || !/^\d{6}$/.test(String(otp || "")) || !validPurposes.includes(purpose)) {
    return res.status(400).json({ message: "Email, código y propósito válido son obligatorios" });
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [rows] = await connection.query(
      `SELECT id, otp, attempts, expires_at > NOW() AS is_valid
       FROM otps WHERE email = ? AND purpose = ? FOR UPDATE`,
      [email, purpose]
    );

    if (rows.length === 0 || !rows[0].is_valid) {
      if (rows.length > 0) await connection.query("DELETE FROM otps WHERE id = ?", [rows[0].id]);
      await connection.commit();
      return res.status(400).json({ message: "OTP inválido o expirado" });
    }

    const row = rows[0];
    if (row.attempts >= 5) {
      await connection.query("DELETE FROM otps WHERE id = ?", [row.id]);
      await connection.commit();
      return res.status(429).json({ message: "Se excedió el límite de intentos; solicita otro código" });
    }

    if (String(row.otp) !== String(otp)) {
      const attempts = row.attempts + 1;
      if (attempts >= 5) {
        await connection.query("DELETE FROM otps WHERE id = ?", [row.id]);
      } else {
        await connection.query("UPDATE otps SET attempts = ? WHERE id = ?", [attempts, row.id]);
      }
      await connection.commit();
      return res.status(400).json({ message: "OTP inválido o expirado" });
    }

    await connection.query(
      "UPDATE otps SET verified_at = COALESCE(verified_at, NOW()) WHERE id = ?",
      [row.id]
    );
    await connection.commit();
    return res.json({ message: "OTP verificado correctamente" });
  } catch (err) {
    if (connection) await connection.rollback();
    console.error(err);
    return res.status(500).json({ message: "Error al verificar OTP" });
  } finally {
    connection?.release();
  }
};
