// Versioned, run-once schema migrations.
// sequelize.sync() only creates MISSING tables; every change to an existing table lives here as a
// numbered step. Applied steps are recorded in `schema_migrations`, so each one runs exactly once.
// Steps are also written to be safe on a database that already contains the change.
// To change the schema: add a new step at the END of the list (never edit an applied one).
const { DataTypes } = require('sequelize');

const steps = [
  { id: '001_order_items_makingCost', up: async ({ addColumn }) => addColumn('order_items', 'makingCost', { type: DataTypes.DECIMAL(10, 2), allowNull: true }) },
  { id: '002_menu_items_makingCost', up: async ({ addColumn }) => addColumn('menu_items', 'makingCost', { type: DataTypes.DECIMAL(10, 2), allowNull: true }) },
  {
    id: '003_tables_shape',
    up: async ({ addColumn }) => addColumn('restaurant_tables', 'shape', { type: DataTypes.ENUM('round', 'square', 'rectangle', 'oval'), allowNull: false, defaultValue: 'square' }),
  },
  {
    id: '004_customers_phone_optional',
    up: async ({ qi }) => {
      const cols = await qi.describeTable('customers');
      if (cols.phone && cols.phone.allowNull === false) await qi.changeColumn('customers', 'phone', { type: DataTypes.STRING(20), allowNull: true });
    },
  },
  {
    // Link orders to saved customers; the first time, turn everyone who ordered before into a name-only customer.
    id: '005_orders_customerId_and_backfill',
    up: async ({ qi, sequelize }) => {
      if ((await qi.describeTable('orders')).customerId) return;
      await qi.addColumn('orders', 'customerId', { type: DataTypes.INTEGER, allowNull: true, references: { model: 'customers', key: 'id' }, onDelete: 'SET NULL' });
      const { Customer } = sequelize.models;
      const [rows] = await sequelize.query("SELECT userId, TRIM(customerName) AS name FROM orders WHERE customerName IS NOT NULL AND TRIM(customerName) <> '' ORDER BY id");
      const seen = new Set((await Customer.findAll({ attributes: ['userId', 'name'] })).map((c) => `${c.userId}|${c.name.toLowerCase()}`));
      for (const r of rows) {
        const key = `${r.userId}|${r.name.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        await Customer.create({ userId: r.userId, name: r.name });
      }
      await sequelize.query('UPDATE orders o JOIN customers c ON c.userId = o.userId AND LOWER(c.name) = LOWER(TRIM(o.customerName)) SET o.customerId = c.id');
    },
  },
  // Lets the app invalidate all of a user's tokens (password change / reset).
  { id: '006_users_tokenVersion', up: async ({ addColumn }) => addColumn('users', 'tokenVersion', { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }) },
  // Verification / reset links are looked up by token hash.
  {
    id: '007_users_token_indexes',
    up: async ({ qi }) => {
      const have = Object.values(await qi.showIndex('users')).flat().map((i) => i.name);
      if (!have.includes('users_verify_token_hash')) await qi.addIndex('users', ['verifyTokenHash'], { name: 'users_verify_token_hash' });
      if (!have.includes('users_reset_token_hash')) await qi.addIndex('users', ['resetTokenHash'], { name: 'users_reset_token_hash' });
    },
  },
  // "Is this table still busy?" check when an order is finished.
  {
    id: '008_orders_table_status_index',
    up: async ({ qi }) => {
      const have = (await qi.showIndex('orders')).map((i) => i.name);
      if (!have.includes('orders_table_status')) await qi.addIndex('orders', ['tableId', 'status'], { name: 'orders_table_status' });
    },
  },
];

module.exports = async (sequelize) => {
  const qi = sequelize.getQueryInterface();
  await sequelize.query('CREATE TABLE IF NOT EXISTS schema_migrations (id VARCHAR(100) NOT NULL PRIMARY KEY, appliedAt DATETIME NOT NULL) ENGINE=InnoDB');
  const [done] = await sequelize.query('SELECT id FROM schema_migrations');
  const applied = new Set(done.map((r) => r.id));

  const addColumn = async (table, column, definition) => {
    if (!(await qi.describeTable(table))[column]) await qi.addColumn(table, column, definition);
  };

  for (const step of steps) {
    if (applied.has(step.id)) continue;
    await step.up({ qi, sequelize, addColumn });
    await sequelize.query('INSERT INTO schema_migrations (id, appliedAt) VALUES (:id, UTC_TIMESTAMP())', { replacements: { id: step.id } });
    console.log(`Migration applied: ${step.id}`);
  }
};
