-- Audit stream to append-only storage (S.1 part C, #21): the worker copies
-- every audit event (IDs only) to an object-locked bucket, in the order the
-- transactions got their numbers, and remembers how far it came.

-- The transaction that wrote the event. A transaction that commits late has
-- an old created_at but is never passed over: the stream only reads events of
-- transactions below the oldest one still running. Rows from before have 0
-- (a constant default: the table is not rewritten).
ALTER TABLE audit.events ADD COLUMN tx xid8 NOT NULL DEFAULT '0';
ALTER TABLE audit.events ALTER COLUMN tx SET DEFAULT pg_current_xact_id();
CREATE INDEX events_tx_idx ON audit.events (tx, id);
--> statement-breakpoint
-- One row: the last event in the stream.
CREATE TABLE ops.audit_stream (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  tx xid8 NOT NULL DEFAULT '0',
  event_id uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  -- Events written since the start (a repeated batch counts once).
  events bigint NOT NULL DEFAULT 0,
  shipped_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_updated_at('ops.audit_stream');
INSERT INTO ops.audit_stream DEFAULT VALUES;
--> statement-breakpoint
-- In-place restores (pnpm ops:restore), and where the stream was in the
-- restored database: events after that point, written before the restore,
-- were lost with it and exist only in the stream.
CREATE TABLE ops.database_restores (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  -- Null: the latest backup and all archived WAL.
  target_time timestamptz,
  restored_at timestamptz NOT NULL DEFAULT now(),
  stream_tx xid8 NOT NULL,
  stream_event_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
SELECT app.enable_updated_at('ops.database_restores');
--> statement-breakpoint
-- The tables are reached only through the functions below and by superusers.
ALTER TABLE ops.audit_stream ENABLE ROW LEVEL SECURITY;
ALTER TABLE ops.database_restores ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Where the stream is. A database moved with a dump numbers its transactions
-- from the start again: then the stream starts over (repeats are harmless).
CREATE FUNCTION ops.audit_stream_cursor() RETURNS TABLE (tx text, event_id uuid)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NOT app.is_system() THEN
    RAISE EXCEPTION 'system jobs only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE ops.audit_stream s
  SET tx = '0', event_id = '00000000-0000-0000-0000-000000000000'
  WHERE s.tx >= pg_snapshot_xmax(pg_current_snapshot());
  RETURN QUERY SELECT s.tx::text, s.event_id FROM ops.audit_stream s;
END
$$;
REVOKE ALL ON FUNCTION ops.audit_stream_cursor() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.audit_stream_cursor() TO clubadmin_app;
--> statement-breakpoint
-- The next events after a position, oldest transaction first: IDs, the type
-- and the time, never field names, IP hashes or request IDs.
CREATE FUNCTION ops.audit_stream_batch(p_tx text, p_event_id uuid, p_limit integer)
  RETURNS TABLE (
    tx text, id uuid, at text, action text, club_id uuid, actor_kind text,
    actor_person_id uuid, on_behalf_of_person_id uuid, resource_type text, resource_id uuid)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NOT app.is_system() THEN
    RAISE EXCEPTION 'system jobs only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN QUERY
    SELECT e.tx::text, e.id, to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      e.action, e.club_id, e.actor_kind, e.actor_person_id, e.on_behalf_of_person_id,
      e.resource_type, e.resource_id
    FROM audit.events e
    WHERE (e.tx, e.id) > (p_tx::xid8, p_event_id)
      AND e.tx < pg_snapshot_xmin(pg_current_snapshot())
    ORDER BY e.tx, e.id
    LIMIT p_limit;
END
$$;
REVOKE ALL ON FUNCTION ops.audit_stream_batch(text, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.audit_stream_batch(text, uuid, integer) TO clubadmin_app;
--> statement-breakpoint
-- Moves the position on, unless another run already did.
CREATE FUNCTION ops.audit_stream_advance(
  p_from_tx text, p_from_event_id uuid, p_tx text, p_event_id uuid, p_events integer) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
BEGIN
  IF NOT app.is_system() THEN
    RAISE EXCEPTION 'system jobs only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE ops.audit_stream s
  SET tx = p_tx::xid8, event_id = p_event_id, events = s.events + p_events, shipped_at = now()
  WHERE s.tx = p_from_tx::xid8 AND s.event_id = p_from_event_id;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION ops.audit_stream_advance(text, uuid, text, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.audit_stream_advance(text, uuid, text, uuid, integer) TO clubadmin_app;
--> statement-breakpoint
-- Age in seconds of the first event not in the stream yet; 0 when all are.
CREATE FUNCTION ops.audit_stream_lag() RETURNS double precision
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = pg_catalog, pg_temp
  AS $$
DECLARE
  v_cursor ops.audit_stream;
  v_at timestamptz;
BEGIN
  IF NOT app.is_system() THEN
    RAISE EXCEPTION 'system jobs only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v_cursor FROM ops.audit_stream;
  SELECT e.created_at INTO v_at FROM audit.events e
  WHERE (e.tx, e.id) > (v_cursor.tx, v_cursor.event_id)
  ORDER BY e.tx, e.id LIMIT 1;
  RETURN coalesce(greatest(extract(epoch FROM clock_timestamp() - v_at), 0), 0);
END
$$;
REVOKE ALL ON FUNCTION ops.audit_stream_lag() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION ops.audit_stream_lag() TO clubadmin_app;
