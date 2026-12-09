import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from './api';

const INTERVALO_ACTUALIZACION = 5000;
const LISTA_VACIA = [];
const FILTROS_INICIALES = { cliente: '', servicio: '', estado: '' };

const formatoMoneda = new Intl.NumberFormat('es-PE', {
  style: 'currency', currency: 'PEN',
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const formatoNumero = new Intl.NumberFormat('es-PE', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const formatoFecha = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'medium',
});

function moneda(valor) {
  return valor === null || valor === undefined
    ? '—' : formatoMoneda.format(Number(valor));
}

function porcentaje(valor, incompleto = false) {
  if (valor === null || valor === undefined) {
    return incompleto ? '—' : 'No aplica';
  }
  return `${formatoNumero.format(Number(valor))} %`;
}

function claveCliente(servicio) {
  return servicio.cliente_id || 'sin-cliente';
}

function fechaConsulta(valor) {
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? '—' : formatoFecha.format(fecha);
}

export default function RentabilidadServicios() {
  const [consulta, setConsulta] = useState(null);
  const [error, setError] = useState('');
  const [filtros, setFiltros] = useState(FILTROS_INICIALES);
  const servicios = consulta?.servicios ?? LISTA_VACIA;

  useEffect(() => {
    let activo = true;
    let enCurso = false;
    let controlador;

    async function cargar() {
      if (!activo || enCurso) return;
      enCurso = true;
      controlador = new AbortController();

      try {
        const respuesta = await apiFetch('/rentabilidad', {
          signal: controlador.signal,
          cache: 'no-store',
        });
        const datos = await respuesta.json().catch(() => null);

        if (!respuesta.ok) {
          const fallo = new Error(
            datos?.error || 'No se pudo consultar la rentabilidad.'
          );
          fallo.estado = respuesta.status;
          throw fallo;
        }

        if (!Array.isArray(datos?.servicios)) {
          throw new Error('El servidor no devolvió un listado válido.');
        }

        if (activo) {
          setConsulta(datos);
          setError('');
        }
      } catch (fallo) {
        if (!activo || fallo.name === 'AbortError') return;
        if (fallo.estado === 401 || fallo.estado === 403) setConsulta(null);
        setError(
          fallo instanceof TypeError
            ? 'No se pudo conectar con el servidor.'
            : fallo.message
        );
      } finally {
        enCurso = false;
      }
    }

    function actualizarSiVisible() {
      if (document.visibilityState !== 'hidden') cargar();
    }

    cargar();
    const intervalo = window.setInterval(
      actualizarSiVisible, INTERVALO_ACTUALIZACION
    );
    document.addEventListener('visibilitychange', actualizarSiVisible);
    window.addEventListener('focus', actualizarSiVisible);

    return () => {
      activo = false;
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', actualizarSiVisible);
      window.removeEventListener('focus', actualizarSiVisible);
      controlador?.abort();
    };
  }, []);

  const clientes = useMemo(() => {
    const opciones = new Map();
    servicios.forEach((s) => opciones.set(claveCliente(s), s.cliente_nombre));
    return [...opciones].sort((a, b) => a[1].localeCompare(b[1], 'es'));
  }, [servicios]);

  const opcionesServicio = useMemo(() => servicios.filter(
    (s) => !filtros.cliente || claveCliente(s) === filtros.cliente
  ), [servicios, filtros.cliente]);

  const visibles = useMemo(() => servicios.filter((s) => (
    (!filtros.cliente || claveCliente(s) === filtros.cliente) &&
    (!filtros.servicio || s.servicio_id === filtros.servicio) &&
    (!filtros.estado || s.estado_calculo === filtros.estado)
  )), [servicios, filtros]);

  const totales = useMemo(() => {
    const incompletos = visibles.filter(
      (s) => s.estado_calculo === 'incompleto'
    ).length;
    // Los importes de cada servicio ya llegan redondeados a dos decimales.
    const ingresosCentavos = visibles.reduce(
      (suma, s) => suma + Math.round(Number(s.ingresos) * 100), 0
    );
    const costoCentavos = incompletos ? null : visibles.reduce(
      (suma, s) => suma + Math.round(Number(s.costo) * 100), 0
    );
    const margenCentavos = incompletos ? null : ingresosCentavos - costoCentavos;
    const sinHoras = visibles.every((s) => Number(s.registros_aprobados) === 0);
    const rentabilidad = incompletos ? null : sinHoras ? 0
      : ingresosCentavos === 0 ? null
      : Math.round(margenCentavos / ingresosCentavos * 10000) / 100;

    return {
      ingresos: ingresosCentavos / 100,
      costo: costoCentavos === null ? null : costoCentavos / 100,
      margen: margenCentavos === null ? null : margenCentavos / 100,
      rentabilidad,
      incompletos,
    };
  }, [visibles]);

  function cambiarFiltro(campo, valor) {
    setFiltros((anteriores) => ({
      ...anteriores,
      [campo]: valor,
      ...(campo === 'cliente' ? { servicio: '' } : {}),
    }));
  }

  const tarjetas = [
    { titulo: 'Ingresos del listado', valor: moneda(totales.ingresos) },
    { titulo: 'Costo del listado', valor: moneda(totales.costo) },
    {
      titulo: 'Margen del listado', valor: moneda(totales.margen),
      negativo: totales.margen < 0,
    },
    {
      titulo: 'Rentabilidad sobre ingresos',
      valor: porcentaje(totales.rentabilidad, totales.incompletos > 0),
      negativo: totales.rentabilidad < 0,
    },
  ];

  return (
    <section className="hu006" aria-labelledby="titulo-rentabilidad">
      <header className="modulo__cabecera">
        <h1 id="titulo-rentabilidad">Rentabilidad de servicios</h1>
        <p>Consulta los ingresos, costos y margen de cada servicio según sus horas aprobadas.</p>
      </header>

      <p className="hu006__actualizacion">
        Actualización automática cada 5 segundos mientras esta pantalla esté visible.
        {consulta?.consultado_en && (
          <span>Última consulta: <time dateTime={consulta.consultado_en}>
            {fechaConsulta(consulta.consultado_en)}
          </time></span>
        )}
      </p>

      {error && (
        <p className="aviso aviso--error" role="alert">
          {error} {consulta
            ? 'Se conserva la última consulta exitosa.'
            : 'No hay indicadores disponibles.'} Se reintentará automáticamente.
        </p>
      )}

      {!consulta && !error && <p role="status">Cargando indicadores…</p>}

      {consulta && (
        <>
          <section className="hu006__panel" aria-labelledby="filtros-rentabilidad">
            <h2 id="filtros-rentabilidad">Filtros de consulta</h2>
            <div className="hu006__filtros">
              <div className="campo">
                <label htmlFor="rentabilidad-cliente">Cliente</label>
                <select id="rentabilidad-cliente" value={filtros.cliente}
                  onChange={(e) => cambiarFiltro('cliente', e.target.value)}>
                  <option value="">Todos los clientes</option>
                  {clientes.map(([id, nombre]) => (
                    <option key={id} value={id}>{nombre}</option>
                  ))}
                </select>
              </div>
              <div className="campo">
                <label htmlFor="rentabilidad-servicio">Servicio</label>
                <select id="rentabilidad-servicio" value={filtros.servicio}
                  onChange={(e) => cambiarFiltro('servicio', e.target.value)}>
                  <option value="">Todos los servicios</option>
                  {opcionesServicio.map((s) => (
                    <option key={s.servicio_id} value={s.servicio_id}>
                      {s.servicio_nombre} — {s.cliente_nombre}
                    </option>
                  ))}
                </select>
              </div>
              <div className="campo">
                <label htmlFor="rentabilidad-estado">Estado del cálculo</label>
                <select id="rentabilidad-estado" value={filtros.estado}
                  onChange={(e) => cambiarFiltro('estado', e.target.value)}>
                  <option value="">Todos los estados</option>
                  <option value="completo">Cálculo completo</option>
                  <option value="incompleto">Información incompleta</option>
                  <option value="sin_horas_aprobadas">Sin horas aprobadas</option>
                </select>
              </div>
            </div>
            <div className="hu006__acciones">
              <button type="button" className="boton boton--contorno"
                onClick={() => setFiltros(FILTROS_INICIALES)}>
                Limpiar filtros
              </button>
            </div>
          </section>

          <div>
            <p className="hu006__ayuda">Indicadores de los servicios incluidos en el listado filtrado.</p>
            <div className="metricas-rejilla">
              {tarjetas.map((tarjeta) => (
                <div className="metrica-tarjeta" key={tarjeta.titulo}>
                  <span className="metrica-tarjeta__titulo">{tarjeta.titulo}</span>
                  <strong className={`metrica-tarjeta__valor ${tarjeta.negativo ? 'hu006__negativo' : ''}`}>
                    {tarjeta.valor}
                  </strong>
                </div>
              ))}
            </div>
          </div>

          {totales.incompletos > 0 && (
            <p className="hu006__aviso">
              {totales.incompletos} servicio(s) del listado tienen costos faltantes o solapados.
              El costo, margen y porcentaje del conjunto quedan pendientes hasta completar esa información.
              Los ingresos sí pueden consultarse.
            </p>
          )}

          <section className="hu006__panel" aria-labelledby="listado-rentabilidad">
            <h2 id="listado-rentabilidad">Servicios encontrados ({visibles.length})</h2>
            {visibles.length === 0 ? (
              <p className="hu006__ayuda">{servicios.length === 0
                ? 'Todavía no hay servicios registrados.'
                : 'No hay servicios que coincidan con los filtros seleccionados.'}</p>
            ) : (
              <div className="tabla-contenedor">
                <table className="tabla hu006__tabla">
                  <thead><tr>
                    <th scope="col">Cliente / servicio</th>
                    <th scope="col" className="hu006__numero">Horas aprobadas</th>
                    <th scope="col" className="hu006__numero">Ingresos</th>
                    <th scope="col" className="hu006__numero">Costo</th>
                    <th scope="col" className="hu006__numero">Margen</th>
                    <th scope="col" className="hu006__numero">Rentabilidad %</th>
                    <th scope="col">Estado del cálculo</th>
                  </tr></thead>
                  <tbody>{visibles.map((s) => (
                    <tr key={s.servicio_id}>
                      <td className="hu006__servicio">
                        <strong>{s.cliente_nombre}</strong>
                        <span>{s.servicio_nombre}</span>
                      </td>
                      <td className="hu006__numero">
                        {formatoNumero.format(Number(s.horas_aprobadas))} h
                        <small>{formatoNumero.format(Number(s.horas_facturables))} facturables</small>
                      </td>
                      <td className="hu006__numero">{moneda(s.ingresos)}</td>
                      <td className="hu006__numero">{moneda(s.costo)}</td>
                      <td className={`hu006__numero ${Number(s.margen) < 0 ? 'hu006__negativo' : ''}`}>
                        {moneda(s.margen)}
                      </td>
                      <td className={`hu006__numero ${Number(s.rentabilidad_porcentaje) < 0 ? 'hu006__negativo' : ''}`}>
                        {porcentaje(s.rentabilidad_porcentaje, s.estado_calculo === 'incompleto')}
                      </td>
                      <td>
                        <span className={`hu006__estado hu006__estado--${s.estado_calculo}`}>
                          {s.estado_calculo === 'completo' ? 'Cálculo completo'
                            : s.estado_calculo === 'incompleto' ? 'Información incompleta'
                            : 'Sin horas aprobadas'}
                        </span>
                        {Number(s.registros_sin_costo) > 0 && (
                          <small className="hu006__detalle">{s.registros_sin_costo} registro(s) sin costo para su fecha.</small>
                        )}
                        {Number(s.registros_con_costos_solapados) > 0 && (
                          <small className="hu006__detalle">{s.registros_con_costos_solapados} registro(s) con costos solapados.</small>
                        )}
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>

          <details className="hu006__reglas">
            <summary>Cómo se calculan los indicadores</summary>
            <p><strong>Ingresos:</strong> horas aprobadas facturables × tarifa al cliente del servicio.</p>
            <p><strong>Costo:</strong> suma de todas las horas aprobadas × costo interno del consultor aplicable a la fecha trabajada.</p>
            <p><strong>Margen:</strong> ingresos − costo. <strong>Rentabilidad:</strong> margen ÷ ingresos × 100.</p>
            <p>Sin horas aprobadas, los indicadores son cero. Con horas aprobadas e ingresos iguales a cero, el porcentaje no aplica. Si falta algún costo, «—» indica que el cálculo está pendiente.</p>
          </details>
        </>
      )}
    </section>
  );
}