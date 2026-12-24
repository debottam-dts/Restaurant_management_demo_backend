const { DataTypes } = require('sequelize');
const sequelize = require('../config/db');

const User = sequelize.define(
  'User',
  {
    id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
    name: { type: DataTypes.STRING(80), allowNull: false },
    email: { type: DataTypes.STRING(160), allowNull: false, unique: true },
    phone: { type: DataTypes.STRING(20), allowNull: false },
    password: { type: DataTypes.STRING, allowNull: false },
    tokenVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    isVerified: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    verifyTokenHash: DataTypes.STRING,
    verifyTokenExpires: DataTypes.DATE,
    resetTokenHash: DataTypes.STRING,
    resetTokenExpires: DataTypes.DATE,
  },
  { tableName: 'users' }
);

User.prototype.toSafeJSON = function () {
  const { id, name, email, phone, isVerified, createdAt } = this;
  return { id, name, email, phone, isVerified, createdAt };
};

module.exports = User;
