require('dotenv').config();
const { Sequelize } = require('sequelize');

const cfg = {
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 3306),
  name: process.env.DB_NAME || 'restaurant_db',
  user: process.env.DB_USER || 'root',
  pass: process.env.DB_PASS || '',
};

const sequelize = new Sequelize(cfg.name, cfg.user, cfg.pass, {
  host: cfg.host,
  port: cfg.port,
  dialect: 'mysql',
  logging: false,
  timezone: '+00:00', // timestamps are stored in UTC
  pool: { max: Number(process.env.DB_POOL_MAX || 15), min: 2, acquire: 10000, idle: 10000 },
  dialectOptions: { connectTimeout: 10000 },
  define: { charset: 'utf8mb4', collate: 'utf8mb4_unicode_ci' },
});

// Creates the database if it doesn't exist yet.
sequelize.ensureDatabase = async () => {
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.pass });
  await conn.query(`CREATE DATABASE IF NOT EXISTS \`${cfg.name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.end();
};

module.exports = sequelize;
