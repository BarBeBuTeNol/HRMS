import mysql from "mysql2/promise";
import dotenv from "dotenv";
import path from "path";

dotenv.config();
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const dbHost = process.env.DB_HOST || "localhost";
const dbPort = Number(process.env.DB_PORT) || 3306;
const isLocalHost =
  dbHost === "localhost" || dbHost === "127.0.0.1" || dbHost === "::1";

// Enable TLS 1.2+ automatically for TiDB Cloud Serverless / remote cloud hosts,
// while keeping Local (localhost / 127.0.0.1) without SSL unless DB_SSL=true.
const useSSL =
  process.env.DB_SSL === "true" ||
  (process.env.DB_SSL !== "false" &&
    (!isLocalHost || dbPort === 4000 || dbHost.includes("tidbcloud.com")));

const pool = mysql.createPool({
  host: dbHost,
  port: dbPort,
  user: process.env.DB_USER,
  password: process.env.DB_PASS ?? process.env.DB_PASSWORD ?? undefined,
  database: process.env.DB_NAME,
  timezone: "+07:00", // Fix timezone to Thailand/Local
  connectTimeout: 60000, // 60 seconds
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  ...(useSSL
    ? {
        ssl: {
          minVersion: "TLSv1.2",
          rejectUnauthorized: true,
        },
      }
    : {}),
});

export default pool;
