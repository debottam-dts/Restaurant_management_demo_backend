const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

exports.ORDER_STATUS = ['taken', 'served', 'completed', 'cancelled'];

exports.Order = sequelize.define('Order', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  userId: { type: DataTypes.INTEGER, allowNull: false },
  tableId: { type: DataTypes.INTEGER, allowNull: true },
  type: { type: DataTypes.ENUM('dine_in', 'takeaway'), allowNull: false, defaultValue: 'dine_in' },
  customerId: { type: DataTypes.INTEGER, allowNull: true },
  customerName: { type: DataTypes.STRING(80), allowNull: true },
  notes: { type: DataTypes.STRING(300), allowNull: true },
  status: { type: DataTypes.ENUM(...exports.ORDER_STATUS), allowNull: false, defaultValue: 'taken' },
  total: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
}, { tableName: 'orders', indexes: [{ fields: ['userId', 'status'] }, { fields: ['userId', 'createdAt'] }] });

exports.OrderItem = sequelize.define('OrderItem', {
  id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
  orderId: { type: DataTypes.INTEGER, allowNull: false },
  menuItemId: { type: DataTypes.INTEGER, allowNull: true },
  name: { type: DataTypes.STRING(100), allowNull: false }, // snapshot, survives menu edits
  price: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
  makingCost: { type: DataTypes.DECIMAL(10, 2), allowNull: true }, // snapshot of the menu item's cost at order time
  quantity: { type: DataTypes.INTEGER, allowNull: false },
}, { tableName: 'order_items' });
