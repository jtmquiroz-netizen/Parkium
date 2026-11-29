-- ============================================================
-- Parkium · cancelación sin costo durante los primeros 5 minutos (antes 2)
-- Si el conductor cancela dentro de 5 minutos después de pagar, se le devuelve
-- todo (adelanto + servicio Parkium). Después, el adelanto queda para el recinto
-- y el servicio para Parkium. La anulación en Transbank la hace la función
-- transbank/reembolsar al ver reembolso = true.
-- ============================================================
create or replace function public.cancelar_reserva(p_reserva_id text)
returns public.reservas language plpgsql security definer set search_path = public
as $$
declare v_r public.reservas;
begin
  select * into v_r from public.reservas where id = p_reserva_id and perfil_id = auth.uid() for update;
  if not found then raise exception 'Reserva no encontrada.' using errcode = 'P0002'; end if;
  if v_r.estado not in ('pendiente_pago', 'confirmada') then
    raise exception 'Esta reserva ya no se puede cancelar.' using errcode = 'P0001';
  end if;
  update public.reservas
     set reembolso = (estado = 'confirmada' and pagada_en is not null and now() - pagada_en < interval '5 minutes'),
         estado = 'cancelada', cancelada_en = now()
   where id = p_reserva_id
  returning * into v_r;
  return v_r;
end $$;
