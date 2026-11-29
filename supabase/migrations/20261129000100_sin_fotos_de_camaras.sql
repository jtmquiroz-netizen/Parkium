-- Parkium · las fotos de las cámaras ya no se guardan en la base.
-- El plan de negocios promete que el detector solo transmite el estado de cada plaza (libre u
-- ocupada), nunca imágenes. Antes la base guardaba la última foto de cada cámara para marcar sus
-- plazas; ahora la foto vive solo en el panel mientras el admin marca (la toma del detector o la
-- sube a mano) y lo único que se guarda son los polígonos (camara_plazas, coordenadas 0..1).
drop function if exists public.foto_desde_camara(text, text, integer, integer);
drop function if exists public.guardar_foto_camara(text, text, integer, integer);
drop table if exists public.camaras_fotos;
