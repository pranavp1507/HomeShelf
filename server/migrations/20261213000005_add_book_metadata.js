exports.up = (pgm) => {
  pgm.addColumns('books', {
    publisher: { type: 'varchar(255)' },
    published_year: { type: 'smallint', check: 'published_year BETWEEN 0 AND 2100' },
    shelf_location: { type: 'varchar(100)' },
    notes: { type: 'text' },
  });
};
exports.down = (pgm) => { pgm.dropColumns('books', ['publisher', 'published_year', 'shelf_location', 'notes']); };
