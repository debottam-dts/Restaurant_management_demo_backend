// Escapes % and _ so a search for "50%" matches the text, not "anything".
exports.likeValue = (q) => `%${String(q).replace(/[\\%_]/g, '\\$&')}%`;
