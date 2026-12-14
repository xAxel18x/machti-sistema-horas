import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from './api';
import {
  calcularConsolidado,
  fechaActualPeru,
  FILTROS_INICIALES,
} from './dashboardCalculos';
import './DashboardGerencial.css';

const INTERVALO_ACTUALIZACION = 5000;
const LISTA_VACIA = [];
const CATALOGOS_VACIOS = { clientes: [], pms: [], consultores: [] };

const formatoMoneda = new Intl.NumberFormat('es-PE', {
  style: 'currency',
  currency: 'PEN',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const formatoNumero = new Intl.NumberFormat('es-PE', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const formatoFecha = new Intl.DateTimeFormat('es-PE', {
  timeZone: 'America/Lima',
  dateStyle: 'short',
  timeStyle: 'medium',
});

function formatearMoneda(valor) {
  return valor === null || valor === undefined
    ? '—' : formatoMoneda.format(Number(valor));
}

function formatearHoras(valor) {
  return `${formatoNumero.format(Number(valor || 0))} h`;
}

function formatearPorcentaje(valor, incompleto = false) {
  if (valor === null || valor === undefined) {
    return incompleto ? '—' : 'No aplica';
  }
  return `${formatoNumero.format(Number(valor))} %`;
}

function formatearFechaHora(iso) {
  const fecha = new Date(iso);
  return Number.isNaN(fecha.getTime()) ? '—' : formatoFecha.format(fecha);
}

export default function DashboardGerencial() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');
  const [filtros, setFiltros] = useState(FILTROS_INICIALES);

  useEffect(() => {
    let activo = true;
    let enCurso = false;
    let controlador;

    async function cargarDashboard() {
      if (!activo || enCurso) return;
      enCurso = true;
      controlador = new AbortController();

      try {
        const respuesta = await apiFetch('/dashboard', {
          signal: controlador.signal,
          cache: 'no-store',
        });
        const cuerpo = await respuesta.json().catch(() => null);

        if (!respuesta.ok) {
          const fallo = new Error(
            cuerpo?.error || 'No se pudo consultar el dashboard gerencial.'
          );
          fallo.estado = respuesta.status;
          throw fallo;
        }

        if (
          !Array.isArray(cuerpo?.servicios) ||
          !Array.isArray(cuerpo?.registros) ||
          !Array.isArray(cuerpo?.catalogos?.clientes) ||
          !Array.isArray(cuerpo?.catalogos?.pms) ||
          !Array.isArray(cuerpo?.catalogos?.consultores)
        ) {
          throw new Error('El servidor no devolvió un dashboard válido.');
        }

        if (activo) {
          setDatos(cuerpo);
          setError('');
        }
      } catch (fallo) {
        if (!activo || fallo.name === 'AbortError') return;
        if (fallo.estado === 401 || fallo.estado === 403) setDatos(null);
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
      if (document.visibilityState !== 'hidden') cargarDashboard();
    }

    cargarDashboard();
    const intervalo = window.setInterval(
      actualizarSiVisible,
      INTERVALO_ACTUALIZACION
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

  const servicios = datos?.servicios ?? LISTA_VACIA;
  const registros = datos?.registros ?? LISTA_VACIA;
  const catalogos = datos?.catalogos ?? CATALOGOS_VACIOS;

  // Opciones dinámicas del selector Proyecto / Servicio según Cliente y PM elegidos
  const opcionesServicios = useMemo(() => {
    return servicios.filter(
      (s) =>
        (!filtros.cliente || s.cliente_id === filtros.cliente) &&
        (!filtros.pm || s.pm_id === filtros.pm)
    );
  }, [servicios, filtros.cliente, filtros.pm]);

  const hoy = fechaActualPeru();
  const consolidado = useMemo(
    () => calcularConsolidado(servicios, registros, filtros, hoy),
    [servicios, registros, filtros, hoy]
  );

  function actualizarFiltro(campo, valor) {
    setFiltros((prev) => ({
      ...prev,
      [campo]: valor,
      ...(campo === 'cliente' || campo === 'pm' ? { servicio: '' } : {}),
    }));
  }

  const cantidadFiltrosActivos = Object.values(filtros).filter(Boolean).length;

  // Top 5 servicios por ingresos o ventas proyectadas para gráfico comparativo
  const topServicios = useMemo(() => {
    return [...consolidado.detalleServicios]
      .sort(
        (a, b) =>
          b.ingresos - a.ingresos ||
          b.ventas_proyectadas - a.ventas_proyectadas
      )
      .slice(0, 5);
  }, [consolidado.detalleServicios]);

  const maxIngresoTop = useMemo(() => {
    const maximo = topServicios.reduce(
      (max, s) => Math.max(max, s.ingresos, s.ventas_proyectadas),
      0
    );
    return maximo > 0 ? maximo : 1;
  }, [topServicios]);

  const totalHorasBarra = consolidado.horasTrabajadas || 1;
  const pctAprobadas = Math.round(
    (consolidado.horasAprobadas / totalHorasBarra) * 100
  );
  const pctPendientes = Math.round(
    (consolidado.horasPendientes / totalHorasBarra) * 100
  );
  const pctObservadas = Math.max(0, 100 - pctAprobadas - pctPendientes);

  return (
    <section className="hu007" aria-labelledby="titulo-dashboard">
      <header className="modulo__cabecera">
        <div className="hu007__cabecera-fila">
          <div>
            <h1 id="titulo-dashboard">Dashboard gerencial</h1>
            <p>
              Situación financiera y operativa consolidada en tiempo real de
              todos los proyectos y servicios de MACH TI.
            </p>
          </div>
        </div>
      </header>

      <p className="hu007__actualizacion">
        <span>
          Actualización automática en tiempo real cada 5 segundos mientras esta
          pantalla esté activa.
        </span>
        {datos?.consultado_en && (
          <span>
            Última sincronización:{' '}
            <time dateTime={datos.consultado_en}>
              {formatearFechaHora(datos.consultado_en)}
            </time>
          </span>
        )}
      </p>

      {error && (
        <p className="aviso aviso--error" role="alert">
          {error}{' '}
          {datos
            ? 'Mostrando la última sincronización disponible.'
            : 'Reintentando conexión automáticamente.'}
        </p>
      )}

      {!datos && !error && (
        <p role="status">Cargando indicadores consolidados del dashboard…</p>
      )}

      {datos && (
        <>
          {/* ESCENARIO 2: PANEL DE FILTROS MULTICRITERIO */}
          <section
            className="hu007__panel"
            aria-labelledby="titulo-filtros-dashboard"
          >
            <div className="hu007__panel-titulo">
              <h2 id="titulo-filtros-dashboard">Filtros del dashboard</h2>
              {cantidadFiltrosActivos > 0 && (
                <span className="hu007__chip-activo">
                  {cantidadFiltrosActivos} filtro(s) aplicado(s)
                </span>
              )}
            </div>

            <div className="hu007__filtros-grid">
              <div className="campo">
                <label htmlFor="dash-cliente">Cliente</label>
                <select
                  id="dash-cliente"
                  value={filtros.cliente}
                  onChange={(e) => actualizarFiltro('cliente', e.target.value)}
                >
                  <option value="">Todos los clientes</option>
                  {catalogos.clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              </div>

              <div className="campo">
                <label htmlFor="dash-servicio">Proyecto / Servicio</label>
                <select
                  id="dash-servicio"
                  value={filtros.servicio}
                  onChange={(e) => actualizarFiltro('servicio', e.target.value)}
                >
                  <option value="">Todos los servicios</option>
                  {opcionesServicios.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.nombre} — {s.cliente_nombre}
                    </option>
                  ))}
                </select>
              </div>

              <div className="campo">
                <label htmlFor="dash-pm">Project Manager (PM)</label>
                <select
                  id="dash-pm"
                  value={filtros.pm}
                  onChange={(e) => actualizarFiltro('pm', e.target.value)}
                >
                  <option value="">Todos los PM</option>
                  {catalogos.pms.map((pm) => (
                    <option key={pm.id} value={pm.id}>
                      {pm.nombre}
                    </option>
                  ))}
                </select>
              </div>

              <div className="campo">
                <label htmlFor="dash-consultor">Consultor</label>
                <select
                  id="dash-consultor"
                  value={filtros.consultor}
                  onChange={(e) =>
                    actualizarFiltro('consultor', e.target.value)
                  }
                >
                  <option value="">Todos los consultores</option>
                  {catalogos.consultores.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </select>
              </div>

              <div className="campo">
                <label htmlFor="dash-mes">Mes (periodo)</label>
                <input
                  id="dash-mes"
                  type="month"
                  value={filtros.mes}
                  onChange={(e) => actualizarFiltro('mes', e.target.value)}
                />
              </div>

              <div className="campo">
                <label htmlFor="dash-estado">Estado</label>
                <select
                  id="dash-estado"
                  value={filtros.estado}
                  onChange={(e) => actualizarFiltro('estado', e.target.value)}
                >
                  <option value="">Todos los estados</option>
                  <optgroup label="Estado de registros de horas">
                    <option value="horas:aprobado">Horas aprobadas</option>
                    <option value="horas:pendiente">Horas pendientes</option>
                    <option value="horas:observado">Horas observadas</option>
                  </optgroup>
                  <optgroup label="Estado operativo del servicio">
                    <option value="servicio:por_iniciar">
                      Servicio por iniciar
                    </option>
                    <option value="servicio:en_ejecucion">
                      Servicio en ejecución
                    </option>
                    <option value="servicio:finalizado">
                      Servicio finalizado
                    </option>
                    <option value="servicio:con_horas">
                      Con horas registradas
                    </option>
                    <option value="servicio:sin_horas">
                      Sin horas registradas
                    </option>
                  </optgroup>
                </select>
              </div>
            </div>

            <div className="hu007__acciones-filtro">
              <span className="hu007__kpi-sub">
                Mostrando indicadores para{' '}
                <strong>{consolidado.detalleServicios.length}</strong>{' '}
                servicio(s) en la selección.
              </span>
              <button
                type="button"
                className="boton boton--contorno"
                onClick={() => setFiltros(FILTROS_INICIALES)}
              >
                Limpiar filtros
              </button>
            </div>
          </section>

          {/* ESCENARIO 3: MENSAJE CUANDO NO HAY DATOS EN EL PERIODO */}
          {consolidado.sinDatos && (
            <div className="hu007__sin-datos" role="status">
              <div className="hu007__sin-datos-icono" aria-hidden="true">
                i
              </div>
              <div>
                <strong>Sin información disponible</strong>
                <p>
                  No se encontraron registros de horas ni facturación para el
                  periodo o los filtros seleccionados. Todos los indicadores se
                  muestran en cero.
                </p>
              </div>
            </div>
          )}

          {/* ESCENARIO 1: INDICADORES FINANCIEROS CONSOLIDADOS */}
          <div>
            <h2 className="hu007__seccion-titulo">
              Indicadores financieros consolidados
            </h2>
            <div className="hu007__kpis-financieros">
              <article className="hu007__kpi hu007__kpi--proyectado">
                <span className="hu007__kpi-etiqueta">Ventas proyectadas</span>
                <strong className="hu007__kpi-valor">
                  {formatearMoneda(consolidado.ventasProyectadas)}
                </strong>
                <span className="hu007__kpi-sub">
                  Valor total contratado de los servicios seleccionados
                </span>
              </article>

              <article className="hu007__kpi hu007__kpi--ingresos">
                <span className="hu007__kpi-etiqueta">Ingresos</span>
                <strong className="hu007__kpi-valor">
                  {formatearMoneda(consolidado.ingresos)}
                </strong>
                <span className="hu007__kpi-sub">
                  Horas aprobadas facturables × tarifa
                </span>
              </article>

              <article className="hu007__kpi hu007__kpi--costos">
                <span className="hu007__kpi-etiqueta">Costos</span>
                <strong className="hu007__kpi-valor">
                  {formatearMoneda(consolidado.costos)}
                </strong>
                <span className="hu007__kpi-sub">
                  Costo interno de horas aprobadas
                </span>
              </article>

              <article
                className={`hu007__kpi ${
                  consolidado.informacionIncompleta
                    ? 'hu007__kpi--costos'
                    : consolidado.margen < 0
                    ? 'hu007__kpi--negativo'
                    : 'hu007__kpi--margen'
                }`}
              >
                <span className="hu007__kpi-etiqueta">Margen</span>
                <strong
                  className={`hu007__kpi-valor ${
                    consolidado.margen < 0
                      ? 'hu007__kpi-valor--negativo'
                      : consolidado.margen > 0
                      ? 'hu007__kpi-valor--positivo'
                      : ''
                  }`}
                >
                  {formatearMoneda(consolidado.margen)}
                </strong>
                <span className="hu007__kpi-sub">Ingresos − costos internos</span>
              </article>

              <article
                className={`hu007__kpi ${
                  consolidado.rentabilidadPct === null
                    ? 'hu007__kpi--costos'
                    : consolidado.rentabilidadPct < 0
                    ? 'hu007__kpi--negativo'
                    : 'hu007__kpi--margen'
                }`}
              >
                <span className="hu007__kpi-etiqueta">Rentabilidad %</span>
                <strong
                  className={`hu007__kpi-valor ${
                    consolidado.rentabilidadPct < 0
                      ? 'hu007__kpi-valor--negativo'
                      : consolidado.rentabilidadPct > 0
                      ? 'hu007__kpi-valor--positivo'
                      : ''
                  }`}
                >
                  {formatearPorcentaje(
                    consolidado.rentabilidadPct,
                    consolidado.informacionIncompleta
                  )}
                </strong>
                <span className="hu007__kpi-sub">
                  Margen sobre ingresos por horas aprobadas facturables
                </span>
              </article>
            </div>
          </div>

          {consolidado.informacionIncompleta && (
            <p className="hu007__nota-incompletos" role="status">
              Información incompleta: {consolidado.registrosSinCosto} registro(s)
              aprobado(s) sin costo para su fecha de trabajo y{' '}
              {consolidado.registrosConCostosSolapados} con costos solapados.
              El costo, margen y porcentaje del conjunto quedan pendientes
              hasta completar o corregir el historial en Finanzas. Los ingresos
              sí pueden consultarse.
            </p>
          )}

          {/* ESCENARIO 1: INDICADORES OPERATIVOS DE HORAS */}
          <div>
            <h2 className="hu007__seccion-titulo">
              Indicadores operativos de horas
            </h2>
            <div className="hu007__kpis-horas">
              <article className="hu007__kpi">
                <span className="hu007__kpi-etiqueta">Horas trabajadas</span>
                <strong className="hu007__kpi-valor">
                  {formatearHoras(consolidado.horasTrabajadas)}
                </strong>
                <span className="hu007__kpi-sub">
                  {formatearHoras(consolidado.horasFacturables)} facturables en
                  total
                </span>
              </article>

              <article className="hu007__kpi">
                <span className="hu007__kpi-etiqueta">Horas aprobadas</span>
                <strong className="hu007__kpi-valor hu007__kpi-valor--positivo">
                  {formatearHoras(consolidado.horasAprobadas)}
                </strong>
                <span className="hu007__kpi-sub">Validadas por los PM</span>
              </article>

              <article className="hu007__kpi">
                <span className="hu007__kpi-etiqueta">Horas pendientes</span>
                <strong className="hu007__kpi-valor">
                  {formatearHoras(consolidado.horasPendientes)}
                </strong>
                <span className="hu007__kpi-sub">
                  {consolidado.horasObservadas > 0
                    ? `+ ${formatearHoras(consolidado.horasObservadas)} observadas`
                    : 'En espera de aprobación'}
                </span>
              </article>

              <article className="hu007__kpi">
                <span className="hu007__kpi-etiqueta">Horas no facturables</span>
                <strong className="hu007__kpi-valor">
                  {formatearHoras(consolidado.horasNoFacturables)}
                </strong>
                <span className="hu007__kpi-sub">
                  Gestión interna / soporte sin cobro
                </span>
              </article>
            </div>
          </div>

          {/* PANELES VISUALES EJECUTIVOS */}
          {!consolidado.sinDatos && (
            <div className="hu007__graficos-grid">
              <section className="hu007__panel">
                <div className="hu007__panel-titulo">
                  <h2>Distribución de horas trabajadas</h2>
                </div>
                {consolidado.horasTrabajadas === 0 ? (
                  <p className="hu007__kpi-sub">
                    Aún no hay horas registradas en los servicios seleccionados.
                  </p>
                ) : (
                  <>
                    <div
                      className="hu007__barra-apilada"
                      aria-label="Proporción de estados de horas"
                    >
                      <div
                        className="hu007__seg--aprobado"
                        style={{ width: `${pctAprobadas}%` }}
                        title={`Aprobadas: ${pctAprobadas}%`}
                      />
                      <div
                        className="hu007__seg--pendiente"
                        style={{ width: `${pctPendientes}%` }}
                        title={`Pendientes: ${pctPendientes}%`}
                      />
                      <div
                        className="hu007__seg--observado"
                        style={{ width: `${pctObservadas}%` }}
                        title={`Observadas: ${pctObservadas}%`}
                      />
                    </div>
                    <div className="hu007__leyenda">
                      <span className="hu007__leyenda-item">
                        <span
                          className="hu007__punto"
                          style={{ background: '#16a34a' }}
                        />
                        Aprobadas ({pctAprobadas}%)
                      </span>
                      <span className="hu007__leyenda-item">
                        <span
                          className="hu007__punto"
                          style={{ background: '#eab308' }}
                        />
                        Pendientes ({pctPendientes}%)
                      </span>
                      {consolidado.horasObservadas > 0 && (
                        <span className="hu007__leyenda-item">
                          <span
                            className="hu007__punto"
                            style={{ background: '#ef4444' }}
                          />
                          Observadas ({pctObservadas}%)
                        </span>
                      )}
                    </div>
                  </>
                )}
              </section>

              <section className="hu007__panel">
                <div className="hu007__panel-titulo">
                  <h2>Top servicios (Ingresos vs. Proyectado)</h2>
                </div>
                {topServicios.length === 0 ? (
                  <p className="hu007__kpi-sub">Sin servicios para graficar.</p>
                ) : (
                  <div className="hu007__barras-lista">
                    {topServicios.map((s) => {
                      const anchoPct = Math.min(
                        100,
                        Math.round((s.ingresos / maxIngresoTop) * 100)
                      );
                      return (
                        <div key={s.id}>
                          <div className="hu007__barra-item-cabecera">
                            <span>
                              <strong>{s.cliente_nombre}</strong> — {s.nombre}
                            </span>
                            <span>
                              <strong>{formatearMoneda(s.ingresos)}</strong> /{' '}
                              {formatearMoneda(s.ventas_proyectadas)}
                            </span>
                          </div>
                          <div className="hu007__barra-pista">
                            <div
                              className="hu007__barra-relleno"
                              style={{ width: `${anchoPct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TABLA CONSOLIDADA DE SERVICIOS Y PROYECTOS */}
          <section
            className="hu007__panel"
            aria-labelledby="titulo-tabla-dashboard"
          >
            <div className="hu007__panel-titulo">
              <h2 id="titulo-tabla-dashboard">
                Consolidado por proyecto y servicio (
                {consolidado.detalleServicios.length})
              </h2>
            </div>

            {consolidado.detalleServicios.length === 0 ? (
              <p className="hu007__kpi-sub">
                Sin información disponible para listar en la tabla con los
                filtros actuales.
              </p>
            ) : (
              <div className="tabla-contenedor">
                <table className="tabla">
                  <thead>
                    <tr>
                      <th scope="col">Cliente / Servicio</th>
                      <th scope="col">PM responsable</th>
                      <th scope="col" className="hu007__numero">
                        Ventas proyectadas
                      </th>
                      <th scope="col" className="hu007__numero">
                        H. trabajadas
                      </th>
                      <th scope="col" className="hu007__numero">
                        H. aprobadas
                      </th>
                      <th scope="col" className="hu007__numero">
                        Ingresos
                      </th>
                      <th scope="col" className="hu007__numero">
                        Costos
                      </th>
                      <th scope="col" className="hu007__numero">
                        Margen
                      </th>
                      <th scope="col" className="hu007__numero">
                        Rentabilidad %
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {consolidado.detalleServicios.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <strong>{s.cliente_nombre}</strong>
                          <div className="hu007__kpi-sub">{s.nombre}</div>
                        </td>
                        <td>{s.pm_nombre}</td>
                        <td className="hu007__numero">
                          {formatearMoneda(s.ventas_proyectadas)}
                        </td>
                        <td className="hu007__numero">
                          {formatearHoras(s.horas_trabajadas)}
                          {s.horas_pendientes > 0 && (
                            <div className="hu007__kpi-sub">
                              {formatearHoras(s.horas_pendientes)} pend.
                            </div>
                          )}
                        </td>
                        <td className="hu007__numero">
                          {formatearHoras(s.horas_aprobadas)}
                        </td>
                        <td className="hu007__numero">
                          {formatearMoneda(s.ingresos)}
                        </td>
                        <td className="hu007__numero">
                          {formatearMoneda(s.costos)}
                          {s.estado_calculo === 'incompleto' && (
                            <div>
                              <span className="hu007__badge hu007__badge--warn">
                                Información incompleta
                              </span>
                              <div className="hu007__kpi-sub">
                                {s.registros_sin_costo} sin costo;{' '}
                                {s.registros_con_costos_solapados} solapados.
                              </div>
                            </div>
                          )}
                        </td>
                        <td
                          className={`hu007__numero ${
                            s.margen < 0 ? 'hu007__kpi-valor--negativo' : ''
                          }`}
                        >
                          {formatearMoneda(s.margen)}
                        </td>
                        <td className="hu007__numero">
                          <span
                            className={`hu007__badge ${
                              s.estado_calculo === 'incompleto'
                                ? 'hu007__badge--warn'
                                : s.horas_aprobadas === 0 ||
                                  s.rentabilidad_pct === null
                                ? 'hu007__badge--neutral'
                                : s.rentabilidad_pct >= 0
                                ? 'hu007__badge--ok'
                                : 'hu007__badge--warn'
                            }`}
                          >
                            {formatearPorcentaje(
                              s.rentabilidad_pct,
                              s.estado_calculo === 'incompleto'
                            )}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <details className="hu006__reglas">
            <summary>Cómo se calculan los indicadores</summary>
            <p>
              Ingresos: horas aprobadas facturables × tarifa del servicio.
              Costo: todas las horas aprobadas, incluidas las no facturables,
              multiplicadas por el costo del colaborador aplicable a la fecha
              del trabajo. Margen: ingresos − costo. Rentabilidad: margen ÷
              ingresos × 100; con horas aprobadas e ingresos en cero, no aplica.
            </p>
            <p>
              Las ventas proyectadas representan el valor completo contratado
              (tarifa × horas contratadas), contado una vez por servicio.
              No se prorratean por mes ni por consultor. Al seleccionar un mes
              o un estado de horas se incluyen los servicios con registros que
              coincidan; si no hay registros, todos los indicadores quedan en
              cero. Proyecto y servicio se consultan en el mismo selector.
            </p>
            <p>
              El mes corresponde a la fecha del trabajo. Los estados por iniciar,
              en ejecución y finalizado se determinan con las fechas del servicio
              y el día actual de Perú. Un costo faltante o solapado deja
              pendientes los indicadores que dependen de él.
            </p>
          </details>
        </>
      )}
    </section>
  );
}