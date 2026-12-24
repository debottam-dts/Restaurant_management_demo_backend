const { Op } = require('sequelize');
const User = require('../models/User');
const { Staff } = require('../models/Staff');
const { Customer } = require('../models/Customer');

// A mobile number may belong to only one person: the owner's own account, a staff member or a
// customer of this restaurant. Login accounts are unique across the whole system.
// `except` skips the record being edited: { staffId } | { customerId } | { selfUser: true }.
exports.phoneTaken = async (userId, phone, except = {}) => {
  const ne = (id) => (id ? { id: { [Op.ne]: id } } : {});
  const [otherUser, owner, staff, customer] = await Promise.all([
    User.findOne({ where: { phone, id: { [Op.ne]: userId } } }),
    except.selfUser ? null : User.findOne({ where: { phone, id: userId } }),
    Staff.findOne({ where: { userId, phone, ...ne(except.staffId) } }),
    Customer.findOne({ where: { userId, phone, ...ne(except.customerId) } }),
  ]);
  if (otherUser) return 'This mobile number is already registered to another account.';
  if (owner) return 'This mobile number is already used by your account.';
  if (staff) return 'This mobile number already belongs to a staff member.';
  if (customer) return 'This mobile number already belongs to a customer.';
  return null;
};
