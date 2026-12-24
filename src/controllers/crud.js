const { Op } = require('sequelize');
const { likeValue } = require('../utils/like');

// Generic owner-scoped CRUD. Every query is restricted to req.user.id.
module.exports = ({ Model, fields, unique = [], searchFields = [], filters = [], order = [['createdAt', 'DESC']], label, beforeDelete, extraCheck }) => {
  const pick = (body) => Object.fromEntries(fields.filter((f) => body[f] !== undefined).map((f) => [f, body[f]]));

  const checkUnique = async (req, data, ignoreId) => {
    const errors = {};
    for (const f of unique) {
      if (data[f] === undefined) continue;
      const where = { userId: req.user.id, [f]: data[f] };
      if (ignoreId) where.id = { [Op.ne]: ignoreId };
      if (await Model.findOne({ where })) errors[f] = `This ${f} is already in use.`;
    }
    if (extraCheck) Object.assign(errors, await extraCheck(req, data, ignoreId));
    return Object.keys(errors).length ? errors : null;
  };
  const find = (req) => Model.findOne({ where: { id: req.params.id, userId: req.user.id } });

  return {
    list: async (req, res) => {
      const where = { userId: req.user.id };
      for (const f of filters) if (typeof req.query[f] === 'string' && req.query[f]) where[f] = req.query[f];
      const q = String(req.query.q ?? '').trim();
      if (q && searchFields.length) where[Op.or] = searchFields.map((f) => ({ [f]: { [Op.like]: likeValue(q) } }));
      // ?limit= (1-500, default 500) and ?offset= for paging; `total` is the full match count.
      const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 500, 1), 500);
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      const { rows, count } = await Model.findAndCountAll({ where, order, limit, offset });
      res.json({ items: rows, total: count });
    },
    create: async (req, res) => {
      const data = pick(req.body);
      const dup = await checkUnique(req, data);
      if (dup) return res.status(409).json({ message: 'Please fix the highlighted fields.', errors: dup });
      res.status(201).json({ item: await Model.create({ ...data, userId: req.user.id }) });
    },
    update: async (req, res) => {
      const item = await find(req);
      if (!item) return res.status(404).json({ message: `${label} not found.` });
      const data = pick(req.body);
      const dup = await checkUnique(req, data, item.id);
      if (dup) return res.status(409).json({ message: 'Please fix the highlighted fields.', errors: dup });
      res.json({ item: await item.update(data) });
    },
    remove: async (req, res) => {
      const item = await find(req);
      if (!item) return res.status(404).json({ message: `${label} not found.` });
      if (beforeDelete) {
        const problem = await beforeDelete(item);
        if (problem) return res.status(409).json({ message: problem });
      }
      await item.destroy();
      res.json({ message: `${label} deleted.` });
    },
  };
};
