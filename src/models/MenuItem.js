const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

exports.MenuItem = sequelize.define('MenuItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  name: { type: DataTypes.STRING(100), allowNull: false },
  description: { type: DataTypes.STRING(500), allowNull: true },
  category: { type: DataTypes.STRING(50), allowNull: false },
  price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  makingCost: { type: DataTypes.DECIMAL(10, 2), allowNull: true },
  isVeg: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  isAvailable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  prepTime: { type: DataTypes.INTEGER, allowNull: true },
  imageUrl: { type: DataTypes.STRING(500), allowNull: true },
}, { tableName: 'menu_items', indexes: [{ unique: true, fields: ['userId', 'name'] }] });
