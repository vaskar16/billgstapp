UPDATE document_line
SET lot_id = (
  SELECT movement.lot_id
  FROM stock_movement movement
  WHERE movement.doc_line_id = document_line.id
    AND movement.movement_type = 'purchase'
    AND movement.deleted_at IS NULL
  ORDER BY movement.rowid
  LIMIT 1
)
WHERE lot_id IS NULL
  AND EXISTS (
    SELECT 1
    FROM document document_row
    WHERE document_row.id = document_line.document_id
      AND document_row.doc_type = 'purchase'
  );
