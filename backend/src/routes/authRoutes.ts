import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import pool from "../config/db";
import { RowDataPacket } from "mysql2";

interface UserRow extends RowDataPacket {
  id: number;
  username: string;
  role_id: number;
  role_name: string;
  password: string;
  department_id: number;
  failed_login_attempts: number | null;
  locked_until: Date | string | null;
}

const router = Router();

router.post("/login", async (req, res) => {
  const { username, password } = req.body as {
    username?: string;
    password?: string;
  };

  if (!username || !password) {
    return res
      .status(400)
      .json({ ok: false, message: "❌ ต้องกรอก username และ password" });
  }

  try {
    // 1. Join roles table เพื่อเอา role_name และดึงข้อมูลสถานะการล็อกบัญชี
    const [rows] = await pool.query<UserRow[]>(
      `SELECT u.id, u.username, u.role_id, u.department_id, u.password,
              u.failed_login_attempts, u.locked_until, r.role_name
       FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE u.username = ?
       LIMIT 1`,
      [username],
    );

    if (!rows.length) {
      return res.status(401).json({ ok: false, message: "❌ ไม่พบผู้ใช้" });
    }

    const user = rows[0];

    // 1.5 ตรวจสอบว่าบัญชีถูกล็อกอยู่หรือไม่
    if (user.locked_until) {
      const lockTime = new Date(user.locked_until).getTime();
      const now = Date.now();
      if (!Number.isNaN(lockTime) && lockTime > now) {
        const minutesLeft = Math.ceil((lockTime - now) / 60000);
        return res.status(403).json({
          ok: false,
          message: `บัญชีถูกล็อกชั่วคราวเนื่องจากกรอกรหัสผ่านผิดหลายครั้ง กรุณาลองใหม่ในอีก ${minutesLeft} นาที`,
        });
      }
    }

    // 2. ตรวจสอบรหัสผ่าน (รองรับทั้ง bcrypt hash และรหัสผ่านเดิม)
    let isMatch = false;
    if (user.password && user.password.startsWith("$2")) {
      isMatch = await bcrypt.compare(password, user.password);
    } else {
      isMatch = user.password === password;
    }

    if (!isMatch) {
      const newAttempts = (Number(user.failed_login_attempts) || 0) + 1;

      if (newAttempts >= 3) {
        await pool.query(
          `UPDATE users
           SET failed_login_attempts = ?, locked_until = DATE_ADD(NOW(), INTERVAL 15 MINUTE)
           WHERE id = ?`,
          [newAttempts, user.id],
        );
        return res.status(403).json({
          ok: false,
          message:
            "บัญชีถูกล็อก 15 นาที เนื่องจากกรอกรหัสผ่านผิดครบ 3 ครั้ง กรุณาลองใหม่อีกครั้งภายหลัง",
        });
      }

      await pool.query(
        `UPDATE users SET failed_login_attempts = ? WHERE id = ?`,
        [newAttempts, user.id],
      );

      return res.status(401).json({
        ok: false,
        message: `❌ รหัสผ่านไม่ถูกต้อง (ครั้งที่ ${newAttempts}/3)`,
      });
    }

    // รีเซ็ตจำนวนครั้งที่กรอกผิดเมื่อเข้าสู่ระบบสำเร็จ
    if ((Number(user.failed_login_attempts) || 0) > 0 || user.locked_until) {
      await pool.query(
        `UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?`,
        [user.id],
      );
    }

    // 3. Generate JWT Token first so we can save it in the user session
    const token = jwt.sign(
      {
        id: user.id,
        role: user.role_name, // Ensure this matches middleware expectation
        username: user.username,
      },
      process.env.JWT_SECRET || "fallback-secret-key-change-me",
      { expiresIn: "1d" },
    );

    // 4. ✅ Update User Session for Real-time Status and track active token
    // ตัดให้เหลือ IP แรกและไม่เกิน 45 ตัวอักษร เพื่อป้องกัน VARCHAR(45) overflow บน Proxy/Render
    const rawForwarded = req.headers["x-forwarded-for"];
    const forwardedIp = Array.isArray(rawForwarded)
      ? rawForwarded[0]
      : (rawForwarded || "").split(",")[0];
    const ip = (forwardedIp || req.socket.remoteAddress || "")
      .trim()
      .slice(0, 45);

    await pool.query(
      `INSERT INTO user_sessions (user_id, ip_address, last_activity, token)
       VALUES (?, ?, NOW(), ?)
       ON DUPLICATE KEY UPDATE
       ip_address = VALUES(ip_address),
       last_activity = NOW(),
       token = VALUES(token)`,
      [user.id, ip, token],
    );

    // ✅ บันทึกการกระทำ (User Log)
    try {
      await import("../repository/userRepository").then((repo) =>
        repo.default.logAction(
          user.id,
          "LOGIN",
          "User logged in via Web Interface",
          ip,
          "Info",
          "System Authentication",
          undefined,
        ),
      );
      console.log(`[AUTH] Login log recorded for user ${user.id}`);
    } catch (logErr: any) {
      console.error("[AUTH] Failed to log login action:", {
        userId: user.id,
        code: logErr?.code,
        errno: logErr?.errno,
        sqlState: logErr?.sqlState,
        sqlMessage: logErr?.sqlMessage,
        message: logErr?.message,
      });
    }

    // 5. ส่งข้อมูลกลับ (ไม่ส่ง password)
    const {
      password: _pw,
      failed_login_attempts: _attempts,
      locked_until: _locked,
      ...safeUser
    } = user;

    console.log("✅ Login Success:", { id: safeUser.id, username: safeUser.username, role: safeUser.role_name });
    return res.json({ ok: true, user: safeUser, token });
  } catch (err: any) {
    console.error("[AUTH] /api/auth/login error:", {
      username,
      name: err?.name,
      message: err?.message,
      code: err?.code,
      errno: err?.errno,
      sqlState: err?.sqlState,
      sqlMessage: err?.sqlMessage,
      stack: err?.stack,
    });
    return res.status(500).json({ ok: false, message: "⚠️ Server error" });
  }
});

export default router;
