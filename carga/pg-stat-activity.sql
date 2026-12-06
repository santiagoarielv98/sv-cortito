-- Muestreo de pg_stat_activity usado en el informe de la v4 (#33):
-- docs/aprendizajes/prueba-de-carga-cola-de-clics.md, «Dónde espera Postgres».
--
-- Se lanzó con psql, a la vez que k6 y en segundo plano, una sentencia por -c:
--   docker compose exec db psql -U cortito -d cortito -c "<sentencia>" -c "<sentencia>" ...
-- Todos los -c van en la misma sesión, así que la tabla temporal sobrevive entre ellos.
-- Abajo, las mismas sentencias con saltos de línea y comentarios añadidos para leerlas (en la
-- ejecución iba cada una en una sola línea, sin comentarios); las comillas dobladas ('')
-- son las del cuerpo del DO, que va entre comillas simples.


-- ---------------------------------------------------------------------------------------------
-- Bloque 1: el de la ronda 1 y del diagnóstico `diagnostico-pg-sin-cola-caliente`.
-- AVISO: el DO entero es UNA sola transacción (~34 s: 14 s de espera y ~20 s de muestras).
-- Esa transacción larga frenó a la mitad la ejecución sin cola del enlace caliente. No usarlo así.
-- ---------------------------------------------------------------------------------------------

create temp table s(sample int, t timestamptz, wait_type text, wait_event text, state text, n int);

do 'begin
  perform pg_sleep(14);                -- fin del calentamiento de k6 (10 s) y margen
  for i in 1..40 loop                  -- 40 muestras cada 0,5 s: ~20 s dentro de la medición
    perform pg_stat_clear_snapshot();  -- leer el estado actual, no la foto de la transacción
    insert into s
    select i, clock_timestamp(),
           coalesce(wait_event_type, ''-''), coalesce(wait_event, ''-''), coalesce(state, ''-''),
           count(*)
    from pg_stat_activity
    where backend_type = ''client backend'' and pid <> pg_backend_pid()
    group by 3, 4, 5;
    perform pg_sleep(0.5);
  end loop;
end';

-- Agregado: «por muestra» = total / 40.
select wait_type, wait_event, state,
       count(distinct sample) as samples_seen,
       sum(n) as total,
       round(sum(n) / 40.0, 2) as avg_per_sample,
       max(n) as max
from s
group by 1, 2, 3
order by total desc;

-- Ventana real del muestreo (se comparó con el último GET /:code de los logs o con el sondeo).
select to_char(min(t), 'HH24:MI:SS.MS') as first,
       to_char(max(t), 'HH24:MI:SS.MS') as last,
       count(distinct sample) as samples
from s;

-- Detalle muestra a muestra.
select sample, to_char(t, 'HH24:MI:SS.MS') as t, wait_type, wait_event, state, n
from s
order by sample, n desc;


-- ---------------------------------------------------------------------------------------------
-- Bloque 2: el del diagnóstico `diagnostico-pg-sin-cola-caliente-2`, con COMMIT entre muestras.
-- Un DO lanzado fuera de una transacción explícita puede hacer COMMIT (PostgreSQL 11+): cada
-- muestra va en su propia transacción. sampler_xmin guarda el backend_xmin del propio muestreo;
-- 40 valores distintos confirman que no hubo transacción larga.
-- ---------------------------------------------------------------------------------------------

create temp table s(sample int, t timestamptz, wait_type text, wait_event text, state text, n int,
                    sampler_xmin text);

do 'begin
  for j in 1..28 loop                  -- 14 s de espera, en tramos de 0,5 s con COMMIT
    perform pg_sleep(0.5);
    commit;
  end loop;
  for i in 1..40 loop
    perform pg_stat_clear_snapshot();
    insert into s
    select i, clock_timestamp(),
           coalesce(wait_event_type, ''-''), coalesce(wait_event, ''-''), coalesce(state, ''-''),
           count(*),
           (select backend_xmin::text from pg_stat_activity where pid = pg_backend_pid())
    from pg_stat_activity
    where backend_type = ''client backend'' and pid <> pg_backend_pid()
    group by 3, 4, 5;
    commit;
    perform pg_sleep(0.5);
    commit;
  end loop;
end';

-- Agregado: igual que en el bloque 1, más los backend_xmin distintos del muestreo.
select wait_type, wait_event, state,
       count(distinct sample) as samples_seen,
       sum(n) as total,
       round(sum(n) / 40.0, 2) as avg_per_sample,
       max(n) as max
from s
group by 1, 2, 3
order by total desc;

select to_char(min(t), 'HH24:MI:SS.MS') as first,
       to_char(max(t), 'HH24:MI:SS.MS') as last,
       count(distinct sample) as samples,
       count(distinct sampler_xmin) as distinct_sampler_xmin
from s;

select sample, to_char(t, 'HH24:MI:SS.MS') as t, wait_type, wait_event, state, n
from s
order by sample, n desc;
