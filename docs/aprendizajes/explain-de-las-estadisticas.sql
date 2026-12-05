-- EXPLAIN (ANALYZE, BUFFERS) de las tres agregaciones de GET /api/links/{code}/stats.
-- Mismo SQL que genera Drizzle en postgres-link-repository.ts (countClicks), con el código como
-- literal en lugar de $1. Uso (desde la raíz del repo, en bash o Git Bash, con la BD migrada y el
-- tráfico del bot; pasos completos en explain-de-las-agregaciones.md):
--
--   docker compose exec -T db psql -U cortito -d cortito -v code=bot-2020-500 < docs/aprendizajes/explain-de-las-estadisticas.sql
--
-- No cambia ningún parámetro del planificador (enable_*, random_page_cost...).

\echo '== Por país ==' :code
explain (analyze, buffers)
select "country", count(*) from "clicks"
where "clicks"."link_code" = :'code'
group by "clicks"."country";

\echo '== Por dispositivo ==' :code
explain (analyze, buffers)
select "device", count(*) from "clicks"
where "clicks"."link_code" = :'code'
group by "clicks"."device";

\echo '== Por hora (UTC) ==' :code
explain (analyze, buffers)
select extract(hour from "clicks"."clicked_at" at time zone 'UTC')::int, count(*) from "clicks"
where "clicks"."link_code" = :'code'
group by extract(hour from "clicks"."clicked_at" at time zone 'UTC')::int;
