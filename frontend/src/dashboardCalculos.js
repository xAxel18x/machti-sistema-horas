const LISTA_VACIA = [];

export const FILTROS_INICIALES = {
  cliente: '',
  servicio: '',
  pm: '',
  consultor: '',
  mes: '',
  estado: '',
};

export function fechaActualPeru(fecha = new Date()) {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Lima',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(fecha);
  const valor = (tipo) => partes.find((parte) => parte.type === tipo).value;
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

function consolidadoVacio() {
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
    registrosConCostosSolapados: 0,
    informacionIncompleta: false,
    detalleServicios: LISTA_VACIA,
  };
}

export function calcularConsolidado(
  servicios,
  registros,
  seleccion = FILTROS_INICIALES,
  hoy = fechaActualPeru()
) {
  const filtros = { ...FILTROS_INICIALES, ...seleccion };
  const serviciosConHorasDeConsultor = new Set(
    registros
      .filter((r) => r.consultor_id === filtros.consultor)
      .map((r) => r.servicio_id)
  );

  let candidatos = servicios.filter((s) => {
    if (filtros.cliente && s.cliente_id !== filtros.cliente) return false;
    if (filtros.servicio && s.id !== filtros.servicio) return false;
    if (filtros.pm && s.pm_id !== filtros.pm) return false;
    if (
      filtros.consultor &&
      !s.consultores_asignados.includes(filtros.consultor) &&
      !serviciosConHorasDeConsultor.has(s.id)
    ) return false;

    if (filtros.estado === 'servicio:en_ejecucion') {
      return (!s.fecha_inicio || s.fecha_inicio <= hoy) &&
        (!s.fecha_fin || s.fecha_fin >= hoy);
    }
    if (filtros.estado === 'servicio:finalizado') {
      return Boolean(s.fecha_fin && s.fecha_fin < hoy);
    }
    if (filtros.estado === 'servicio:por_iniciar') {
      return Boolean(s.fecha_inicio && s.fecha_inicio > hoy);
    }
    return true;
  });

  const idsCandidatos = new Set(candidatos.map((s) => s.id));
  const registrosFiltrados = registros.filter((r) => {
    if (!idsCandidatos.has(r.servicio_id)) return false;
    if (filtros.consultor && r.consultor_id !== filtros.consultor) return false;
    if (filtros.mes && r.mes !== filtros.mes) return false;
    if (filtros.estado.startsWith('horas:')) {
      return r.estado === filtros.estado.slice('horas:'.length);
    }
    return true;
  });

  const registrosPorServicio = new Map();
  for (const registro of registrosFiltrados) {
    if (!registrosPorServicio.has(registro.servicio_id)) {
      registrosPorServicio.set(registro.servicio_id, []);
    }
    registrosPorServicio.get(registro.servicio_id).push(registro);
  }

  if (filtros.estado === 'servicio:con_horas') {
    candidatos = candidatos.filter((s) => registrosPorServicio.has(s.id));
  } else if (filtros.estado === 'servicio:sin_horas') {
    candidatos = candidatos.filter((s) => !registrosPorServicio.has(s.id));
  }

  // Los filtros de actividad se aplican después de todos los filtros de servicio.
  // Un mes sin registros debe dar ceros aunque existan contratos presupuestados.
  const exigeActividad = Boolean(filtros.mes) || filtros.estado.startsWith('horas:');
  const visibles = exigeActividad
    ? candidatos.filter((s) => registrosPorServicio.has(s.id))
    : candidatos;
  if (visibles.length === 0) return consolidadoVacio();

  const resultado = { ...consolidadoVacio(), sinDatos: false };
  let proyeccionCent = 0;
  let ingresoCent = 0;
  let costoCent = 0;
  let trabajadasCent = 0;
  let aprobadasCent = 0;
  let pendientesCent = 0;
  let observadasCent = 0;
  let noFacturablesCent = 0;
  let facturablesCent = 0;

  resultado.detalleServicios = visibles.map((servicio) => {
    const lista = registrosPorServicio.get(servicio.id) || LISTA_VACIA;
    // Horas y tarifas admiten dos decimales: sus productos necesitan cuatro.
    // Se redondea el total por servicio, como en HU006, nunca cada registro.
    let ingresoUnidades = 0;
    let costoUnidades = 0;
    let hTrabajadas = 0;
    let hAprobadas = 0;
    let hPendientes = 0;
    let hObservadas = 0;
    let hNoFacturables = 0;
    let sinCosto = 0;
    let solapados = 0;

    for (const registro of lista) {
      const horasCent = Math.round(Number(registro.horas) * 100);
      hTrabajadas += horasCent;
      if (registro.es_facturable) {
        facturablesCent += horasCent;
      } else {
        noFacturablesCent += horasCent;
        hNoFacturables += horasCent;
      }

      if (registro.estado === 'aprobado') {
        hAprobadas += horasCent;
        ingresoUnidades += Math.round(Number(registro.ingreso) * 10000);
        if (registro.estado_costo === 'ok' && registro.costo !== null) {
          costoUnidades += Math.round(Number(registro.costo) * 10000);
        } else if (registro.estado_costo === 'solapado') {
          solapados += 1;
        } else {
          sinCosto += 1;
        }
      } else if (registro.estado === 'pendiente') {
        hPendientes += horasCent;
      } else if (registro.estado === 'observado') {
        hObservadas += horasCent;
      }
    }

    const ingresosServicioCent = Math.round(ingresoUnidades / 100);
    const costosServicioCent = Math.round(costoUnidades / 100);
    const incompleto = sinCosto + solapados > 0;
    const margenServicioCent = ingresosServicioCent - costosServicioCent;
    const rentabilidad = incompleto ? null : hAprobadas === 0 ? 0
      : ingresosServicioCent === 0 ? null
      : Math.round(margenServicioCent / ingresosServicioCent * 10000) / 100;

    proyeccionCent += Math.round(Number(servicio.ventas_proyectadas) * 100);
    ingresoCent += ingresosServicioCent;
    costoCent += costosServicioCent;
    trabajadasCent += hTrabajadas;
    aprobadasCent += hAprobadas;
    pendientesCent += hPendientes;
    observadasCent += hObservadas;
    resultado.registrosSinCosto += sinCosto;
    resultado.registrosConCostosSolapados += solapados;

    return {
      ...servicio,
      horas_trabajadas: hTrabajadas / 100,
      horas_aprobadas: hAprobadas / 100,
      horas_pendientes: hPendientes / 100,
      horas_observadas: hObservadas / 100,
      horas_no_facturables: hNoFacturables / 100,
      ingresos: ingresosServicioCent / 100,
      costos: incompleto ? null : costosServicioCent / 100,
      margen: incompleto ? null : margenServicioCent / 100,
      rentabilidad_pct: rentabilidad,
      registros_sin_costo: sinCosto,
      registros_con_costos_solapados: solapados,
      estado_calculo: incompleto ? 'incompleto'
        : hAprobadas === 0 ? 'sin_horas_aprobadas' : 'completo',
    };
  });

  const incompleto = resultado.registrosSinCosto +
    resultado.registrosConCostosSolapados > 0;
  const margenCent = ingresoCent - costoCent;
  return {
    ...resultado,
    ventasProyectadas: proyeccionCent / 100,
    ingresos: ingresoCent / 100,
    costos: incompleto ? null : costoCent / 100,
    margen: incompleto ? null : margenCent / 100,
    rentabilidadPct: incompleto ? null : aprobadasCent === 0 ? 0
      : ingresoCent === 0 ? null
      : Math.round(margenCent / ingresoCent * 10000) / 100,
    horasTrabajadas: trabajadasCent / 100,
    horasAprobadas: aprobadasCent / 100,
    horasPendientes: pendientesCent / 100,
    horasObservadas: observadasCent / 100,
    horasNoFacturables: noFacturablesCent / 100,
    horasFacturables: facturablesCent / 100,
    informacionIncompleta: incompleto,
  };
}
