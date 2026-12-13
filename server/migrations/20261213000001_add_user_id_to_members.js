exports.up = (pgm) => {
  pgm.addColumn('members', {
    user_id: { type: 'integer', unique: true, references: '"users"(id)', onDelete: 'SET NULL' },
  });
  pgm.sql(`UPDATE members m SET user_id = u.id FROM users u
           WHERE LOWER(m.email) = LOWER(u.username || '@library.app')`);
};
exports.down = (pgm) => { pgm.dropColumn('members', 'user_id'); };
