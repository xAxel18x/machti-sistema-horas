import { useEffect, useMemo, useState } from 'react';
import { apiFetch } from './api';
import './DashboardGerencial.css';

const INTERVALO_ACTUALIZACION = 5000;
const LISTA_VACIA = [];
const CATALOGOS_VACIOS = { clientes: [], pms: [], consultores: [] };

const FILTROS_INICIALES = {
  cliente: '',
  servicio: '',
  pm: '',
  consultor: '',
  mes: '',
  estado: '',
};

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
  return formatoMoneda.format(Number(valor || 0));
}

function formatearHoras(valor) {
  return `${formatoNumero.format(Number(valor || 0))} h`;
}

function formatearPorcentaje(valor) {
  return `${formatoNumero.format(Number(valor || 0))} %`;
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

  // Motor principal de filtrado y cálculo consolidado
  const consolidado = useMemo(() => {
    const hoyIso = new Date().toISOString().slice(0, 10);

    // Servicios en los que cada consultor registró horas
    const serviciosConHorasDeConsultor = new Set();
    if (filtros.consultor) {
      registros.forEach((r) => {
        if (r.consultor_id === filtros.consultor) {
          serviciosConHorasDeConsultor.add(r.servicio_id);
        }
      });
    }

    // 1. Filtrar servicios base por Cliente, Proyecto/Servicio, PM y Consultor
    let serviciosCandidatos = servicios.filter((s) => {
      if (filtros.cliente && s.cliente_id !== filtros.cliente) return false;
      if (filtros.servicio && s.id !== filtros.servicio) return false;
      if (filtros.pm && s.pm_id !== filtros.pm) return false;
      if (
        filtros.consultor &&
        !s.consultores_asignados.includes(filtros.consultor) &&
        !serviciosConHorasDeConsultor.has(s.id)
      ) {
        return false;
      }
      if (filtros.estado === 'servicio:en_ejecucion') {
        return !s.fecha_fin || s.fecha_fin >= hoyIso;
      }
      if (filtros.estado === 'servicio:finalizado') {
        return Boolean(s.fecha_fin && s.fecha_fin < hoyIso);
      }
      return true;
    });

    const idsCandidatos = new Set(serviciosCandidatos.map((s) => s.id));

    // 2. Filtrar registros de horas asociados
    const registrosFiltrados = registros.filter((r) => {
      if (!idsCandidatos.has(r.servicio_id)) return false;
      if (filtros.consultor && r.consultor_id !== filtros.consultor) {
        return false;
      }
      if (filtros.mes && r.mes !== filtros.mes) return false;
      if (filtros.estado.startsWith('horas:')) {
        const estadoBuscado = filtros.estado.replace('horas:', '');
        if (r.estado !== estadoBuscado) return false;
      }
      return true;
    });

    // Agrupar registros filtrados por servicio
    const registrosPorServicio = new Map();
    registrosFiltrados.forEach((r) => {
      if (!registrosPorServicio.has(r.servicio_id)) {
        registrosPorServicio.set(r.servicio_id, []);
      }
      registrosPorServicio.get(r.servicio_id).push(r);
    });

    if (filtros.estado === 'servicio:con_horas') {
      serviciosCandidatos = serviciosCandidatos.filter((s) =>
        registrosPorServicio.has(s.id)
      );
    } else if (filtros.estado === 'servicio:sin_horas') {
      serviciosCandidatos = serviciosCandidatos.filter(
        (s) => !registrosPorServicio.has(s.id)
      );
    }

    // Escenario 3: si se filtra un mes (o estado de horas) sin registros ni facturación,
    // o no hay servicios ni registros para la combinación seleccionada
    const filtroExigeActividad =
      Boolean(filtros.mes) || filtros.estado.startsWith('horas:');

    const sinDatos = filtroExigeActividad
      ? registrosFiltrados.length === 0
      : serviciosCandidatos.length === 0 && registrosFiltrados.length === 0;

    if (sinDatos) {
      return {
        sinDatos: true,
        ventasProyectadas: 0,
        ingresos: 0,
        costos: 0,
        margen: 0,
        rentabilidadPct: 0,
        horasTrabajadas: 0,
        horasAprobadas: 0,
        horasPendientes: 0,
        horasObservadas: 0,
        horasNoFacturables: 0,
        horasFacturables: 0,
        registrosSinCosto: 0,
        detalleServicios: LISTA_VACIA,
      };
    }

    // Si hay un filtro de mes o de estado de horas activo, enfocamos los servicios con actividad en dicho filtro
    const serviciosActivos = filtroExigeActividad
      ? serviciosCandidatos.filter((s) => registrosPorServicio.has(s.id))
      : serviciosCandidatos;

    let ventasProyectadasCent = 0;
    let ingresosCent = 0;
    let costosCent = 0;

    let horasTrabajadasCent = 0;
    let horasAprobadasCent = 0;
    let horasPendientesCent = 0;
    let horasObservadasCent = 0;
    let horasNoFacturablesCent = 0;
    let horasFacturablesCent = 0;
    let registrosSinCosto = 0;

    const detalleServicios = serviciosActivos.map((s) => {
      const lista = registrosPorServicio.get(s.id) || LISTA_VACIA;
      const proyCent = Math.round(Number(s.ventas_proyectadas || 0) * 100);
      ventasProyectadasCent += proyCent;

      let ingServCent = 0;
      let cosServCent = 0;
      let hTrabCent = 0;
      let hAprobCent = 0;
      let hPendCent = 0;
      let hNoFactCent = 0;
      let sinCostoServ = 0;

      lista.forEach((r) => {
        const hCent = Math.round(Number(r.horas || 0) * 100);
        hTrabCent += hCent;
        horasTrabajadasCent += hCent;

        if (r.es_facturable) {
          horasFacturablesCent += hCent;
        } else {
          hNoFactCent += hCent;
          horasNoFacturablesCent += hCent;
        }

        if (r.estado === 'aprobado') {
          hAprobCent += hCent;
          horasAprobadasCent += hCent;

          const iCent = Math.round(Number(r.ingreso || 0) * 100);
          const cCent = Math.round(Number(r.costo || 0) * 100);
          ingServCent += iCent;
          cosServCent += cCent;
          ingresosCent += iCent;
          costosCent += cCent;

          if (r.estado_costo !== 'ok') {
            sinCostoServ += 1;
            registrosSinCosto += 1;
          }
        } else if (r.estado === 'pendiente') {
          hPendCent += hCent;
          horasPendientesCent += hCent;
        } else if (r.estado === 'observado') {
          horasObservadasCent += hCent;
        }
      });

      const margenServCent = ingServCent - cosServCent;
      const rentServPct =
        ingServCent > 0
          ? Math.round((margenServCent / ingServCent) * 10000) / 100
          : 0;

      return {
        ...s,
        horas_trabajadas: hTrabCent / 100,
        horas_aprobadas: hAprobCent / 100,
        horas_pendientes: hPendCent / 100,
        horas_no_facturables: hNoFactCent / 100,
        ingresos: ingServCent / 100,
        costos: cosServCent / 100,
        margen: margenServCent / 100,
        rentabilidad_pct: rentServPct,
        registros_sin_costo: sinCostoServ,
      };
    });

    const margenCent = ingresosCent - costosCent;
    const rentabilidadPct =
      ingresosCent > 0
        ? Math.round((margenCent / ingresosCent) * 10000) / 100
        : 0;

    return {
      sinDatos: false,
      ventasProyectadas: ventasProyectadasCent / 100,
      ingresos: ingresosCent / 100,
      costos: costosCent / 100,
      margen: margenCent / 100,
      rentabilidadPct,
      horasTrabajadas: horasTrabajadasCent / 100,
      horasAprobadas: horasAprobadasCent / 100,
      horasPendientes: horasPendientesCent / 100,
      horasObservadas: horasObservadasCent / 100,
      horasNoFacturables: horasNoFacturablesCent / 100,
      horasFacturables: horasFacturablesCent / 100,
      registrosSinCosto,
      detalleServicios,
    };
  }, [servicios, registros, filtros]);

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
                servicio(s) activo(s) en la selección.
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
                  Valor contratado (tarifa × horas)
                </span>
              </article>

              <article className="hu007__kpi hu007__kpi--ingresos">
                <span className="hu007__kpi-etiqueta">Ingresos</span>
                <strong className="hu007__kpi-valor">
                  {formatearMoneda(consolidado.ingresos)}
                </strong>
                <span className="hu007__kpi-sub">
                  Facturación por horas aprobadas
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
                  consolidado.margen < 0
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
                  consolidado.rentabilidadPct < 0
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
                  {formatearPorcentaje(consolidado.rentabilidadPct)}
                </strong>
                <span className="hu007__kpi-sub">
                  Margen sobre ingresos reales
                </span>
              </article>
            </div>
          </div>

          {consolidado.registrosSinCosto > 0 && (
            <p className="hu007__nota-incompletos">
              Nota financiera: {consolidado.registrosSinCosto} registro(s) de
              horas aprobadas aún no cuentan con tarifa de costo interno vigente
              para su fecha trabajada. Asigna sus tarifas en el módulo de
              Finanzas para reflejar el 100 % del costo interno.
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
                          {s.registros_sin_costo > 0 && (
                            <div>
                              <span className="hu007__badge hu007__badge--warn">
                                Costo parcial
                              </span>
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
                              s.horas_aprobadas === 0
                                ? 'hu007__badge--neutral'
                                : s.rentabilidad_pct >= 0
                                ? 'hu007__badge--ok'
                                : 'hu007__badge--warn'
                            }`}
                          >
                            {formatearPorcentaje(s.rentabilidad_pct)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
