exports.up = (pgm) => {
  pgm.sql(`DO $$
    DECLARE dups text;
    BEGIN
      SELECT string_agg(ids, '; ') INTO dups FROM (
        SELECT string_agg(id::text, ',') AS ids FROM books WHERE isbn IS NOT NULL
        GROUP BY upper(regexp_replace(isbn, '[-\\s]', '', 'g')) HAVING COUNT(*) > 1
      ) d;
      IF dups IS NOT NULL THEN
        RAISE EXCEPTION 'ISBN collisions after normalization (book ids): %', dups;
      END IF;
    END $$;`);
  pgm.sql(`UPDATE books SET isbn = upper(regexp_replace(isbn, '[-\\s]', '', 'g')) WHERE isbn IS NOT NULL`);
};
exports.down = () => {};
