const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

exports.Customer = sequelize.define('Customer', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  name: { type: DataTypes.STRING(80), allowNull: false },
  phone: { type: DataTypes.STRING(20), allowNull: true }, // optional: customers imported from old orders only have a name
  email: { type: DataTypes.STRING(160), allowNull: true },
  notes: { type: DataTypes.STRING(300), allowNull: true },
}, { tableName: 'customers', indexes: [{ unique: true, fields: ['userId', 'phone'] }] });
