exports.up = (pgm) => {
  pgm.sql(`DO $$
    DECLARE bad text;
    BEGIN
      SELECT string_agg(book_id::text, ',') INTO bad FROM (
        SELECT book_id FROM loans WHERE return_date IS NULL GROUP BY book_id HAVING COUNT(*) > 1) d;
      IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'Books with multiple active loans (fix before migrating): %', bad;
      END IF;
    END $$;`);
  pgm.createIndex('loans', 'book_id', { name: 'loans_one_active_per_book', unique: true, where: 'return_date IS NULL' });
  pgm.sql(`UPDATE books b SET available = NOT EXISTS
           (SELECT 1 FROM loans l WHERE l.book_id = b.id AND l.return_date IS NULL)`);
};

exports.down = (pgm) => { pgm.dropIndex('loans', 'book_id', { name: 'loans_one_active_per_book' }); };
