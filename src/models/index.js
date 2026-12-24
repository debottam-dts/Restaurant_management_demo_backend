const sequelize = require('../config/db');
const User = require('./User');
const { Staff } = require('./Staff');
const { RestaurantTable } = require('./RestaurantTable');
const { MenuItem } = require('./MenuItem');
const { Customer } = require('./Customer');
const { Order, OrderItem } = require('./Order');

for (const M of [Staff, RestaurantTable, MenuItem, Order, Customer]) {
  User.hasMany(M, { foreignKey: 'userId', onDelete: 'CASCADE' });
  M.belongsTo(User, { foreignKey: 'userId' });
}
Customer.hasMany(Order, { foreignKey: 'customerId', onDelete: 'SET NULL' });
Order.belongsTo(Customer, { foreignKey: 'customerId', as: 'customer' });
RestaurantTable.hasMany(Order, { foreignKey: 'tableId', onDelete: 'SET NULL' });
Order.belongsTo(RestaurantTable, { foreignKey: 'tableId', as: 'table' });
Order.hasMany(OrderItem, { foreignKey: 'orderId', as: 'items', onDelete: 'CASCADE' });
OrderItem.belongsTo(Order, { foreignKey: 'orderId' });
MenuItem.hasMany(OrderItem, { foreignKey: 'menuItemId', onDelete: 'SET NULL' });
OrderItem.belongsTo(MenuItem, { foreignKey: 'menuItemId' });

module.exports = { sequelize, User, Staff, RestaurantTable, MenuItem, Order, OrderItem, Customer };
