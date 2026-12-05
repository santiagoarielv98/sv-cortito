-- Comparación del plan de la agregación por país sin índice y con un índice cubriente.
-- Todo va dentro de una transacción que termina en ROLLBACK: el esquema no cambia.
-- Ojo: DROP INDEX bloquea la tabla hasta el ROLLBACK. Solo contra la BD local.
-- Uso (desde la raíz del repo, en bash o Git Bash):
--
--   docker compose exec -T db psql -U cortito -d cortito -v code=bot-2020-500 < docs/aprendizajes/explain-comparar-indices.sql
--
-- No cambia ningún parámetro del planificador (enable_*, random_page_cost...).

begin;

drop index clicks_link_code_idx;

\echo '== Sin índice ==' :code
explain (analyze, buffers)
select "country", count(*) from "clicks"
where "clicks"."link_code" = :'code'
group by "clicks"."country";

create index clicks_link_code_covering_idx on clicks (link_code) include (clicked_at, device, country);
select pg_size_pretty(pg_relation_size('clicks_link_code_covering_idx')) as indice_cubriente;

\echo '== Con índice cubriente ==' :code
explain (analyze, buffers)
select "country", count(*) from "clicks"
where "clicks"."link_code" = :'code'
group by "clicks"."country";

rollback;
