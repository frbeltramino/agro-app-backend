-- Ejecutar una sola vez en bases de datos ya existentes.
-- Los códigos pendientes antes de esta migración vencen inmediatamente.
ALTER TABLE otps
  ADD COLUMN purpose ENUM('register','password_reset') NOT NULL DEFAULT 'register' AFTER email,
  ADD COLUMN attempts TINYINT UNSIGNED NOT NULL DEFAULT 0 AFTER otp,
  ADD COLUMN expires_at DATETIME NULL AFTER attempts,
  ADD COLUMN verified_at DATETIME NULL AFTER expires_at;

UPDATE otps
SET expires_at = NOW();

ALTER TABLE otps
  MODIFY COLUMN expires_at DATETIME NOT NULL,
  DROP INDEX email,
  ADD UNIQUE KEY uq_otps_email_purpose (email, purpose);
