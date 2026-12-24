const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

exports.TABLE_STATUS = ['available', 'occupied', 'reserved'];
exports.TABLE_SHAPES = ['round', 'square', 'rectangle', 'oval'];

exports.RestaurantTable = sequelize.define('RestaurantTable', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  number: { type: DataTypes.STRING(20), allowNull: false },
  capacity: { type: DataTypes.INTEGER, allowNull: false },
  section: { type: DataTypes.STRING(40), allowNull: true },
  shape: { type: DataTypes.ENUM(...exports.TABLE_SHAPES), allowNull: false, defaultValue: 'square' },
  status: { type: DataTypes.ENUM(...exports.TABLE_STATUS), allowNull: false, defaultValue: 'available' },
}, { tableName: 'restaurant_tables', indexes: [{ unique: true, fields: ['userId', 'number'] }] });
