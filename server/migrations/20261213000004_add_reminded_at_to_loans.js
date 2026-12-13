exports.up = (pgm) => { pgm.addColumn('loans', { reminded_at: { type: 'timestamp with time zone' } }); };
exports.down = (pgm) => { pgm.dropColumn('loans', 'reminded_at'); };
