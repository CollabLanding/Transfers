-- Authorize the driver's status-only write before adding server-generated ETA fields.
alter trigger capture_eta_departure on public.transfers rename to zz_capture_eta_departure;
