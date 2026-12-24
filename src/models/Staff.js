const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

exports.ROLES = ['Manager', 'Chef', 'Waiter', 'Cashier', 'Host', 'Bartender', 'Cleaner'];
exports.DUTY = ['on_duty', 'off_duty', 'on_break', 'on_leave'];

exports.Staff = sequelize.define('Staff', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  name: { type: DataTypes.STRING(80), allowNull: false },
  email: { type: DataTypes.STRING(160), allowNull: false },
  phone: { type: DataTypes.STRING(20), allowNull: false },
  role: { type: DataTypes.ENUM(...exports.ROLES), allowNull: false },
  dutyStatus: { type: DataTypes.ENUM(...exports.DUTY), allowNull: false, defaultValue: 'off_duty' },
}, { tableName: 'staff', indexes: [{ unique: true, fields: ['userId', 'email'] }] });
