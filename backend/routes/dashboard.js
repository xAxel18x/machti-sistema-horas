const express = require('express');
const supabase = require('../config/supabase');

const router = express.Router();
const TAMANO_PAGINA = 500;

async function cargarTablaCompleta(nombreTabla, columnas, columnaOrden = 'id') {
  const acumulado = [];
  let desde = 0;

  while (true) {
    let consulta = supabase
      .from(nombreTabla)
      .select(columnas)
      .order(columnaOrden, { ascending: true });
    // Desempatar nombres/fechas para no omitir o repetir filas entre páginas
    if (columnaOrden !== 'id') {
      consulta = consulta.order('id', { ascending: true });
    }
    const { data, error } = await consulta.range(
      desde, desde + TAMANO_PAGINA - 1
    );

    if (error) throw error;

    if (!Array.isArray(data)) {
      throw new Error(`No se recibió un listado válido de ${nombreTabla}.`);
    }
    const filas = data;
    acumulado.push(...filas);

    if (filas.length < TAMANO_PAGINA) break;
    desde += TAMANO_PAGINA;
  }

  return acumulado;
}

router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');

  try {
    const [
      clientesRaw,
      usuariosRaw,
      serviciosRaw,
      asignacionesRaw,
      costosRaw,
      registrosRaw,
    ] = await Promise.all([
      cargarTablaCompleta('clientes', 'id, nombre', 'nombre'),
      cargarTablaCompleta('usuarios', 'id, nombre, rol', 'nombre'),
      cargarTablaCompleta(
        'servicios',
        'id, nombre, cliente_id, pm_responsable, tarifa_cliente, horas_contratadas, horas_presupuestadas, fecha_inicio, fecha_fin',
        'nombre'
      ),
      cargarTablaCompleta(
        'consultores_asignados',
        'id, servicio_id, consultor_id',
        'id'
      ),
      cargarTablaCompleta(
        'costos_colaboradores',
        'id, colaborador_id, costo_hora, fecha_inicio, fecha_fin, vigente',
        'fecha_inicio'
      ),
      cargarTablaCompleta(
        'registros_horas',
        'id, consultor_id, servicio_id, fecha, horas, es_facturable, estado',
        'fecha'
      ),
    ]);

    const mapaClientes = new Map(
      clientesRaw.map((c) => [c.id, c.nombre || 'Sin nombre'])
    );
    const mapaUsuarios = new Map(
      usuariosRaw.map((u) => [
        u.id,
        {
          id: u.id,
          nombre: u.nombre || 'Sin nombre',
          rol: (u.rol || '').toLowerCase().trim(),
        },
      ])
    );

    // Agrupar consultores asignados por servicio
    const asignadosPorServicio = new Map();
    for (const asig of asignacionesRaw) {
      if (!asignadosPorServicio.has(asig.servicio_id)) {
        asignadosPorServicio.set(asig.servicio_id, []);
      }
      asignadosPorServicio.get(asig.servicio_id).push(asig.consultor_id);
    }

    // Agrupar historial de costos por colaborador para cruce por fecha trabajada
    const costosPorColaborador = new Map();
    for (const c of costosRaw) {
      if (!costosPorColaborador.has(c.colaborador_id)) {
        costosPorColaborador.set(c.colaborador_id, []);
      }
      costosPorColaborador.get(c.colaborador_id).push(c);
    }

    const servicios = serviciosRaw.map((s) => {
      const tarifa = Number(s.tarifa_cliente || 0);
      const horasContratadas = Number(
        s.horas_contratadas ?? s.horas_presupuestadas ?? 0
      );
      const ventasProyectadasCentavos = Math.round(
        tarifa * horasContratadas * 100
      );
      const pmInfo = s.pm_responsable ? mapaUsuarios.get(s.pm_responsable) : null;

      return {
        id: s.id,
        nombre: s.nombre || 'Servicio sin nombre',
        cliente_id: s.cliente_id || 'sin-cliente',
        cliente_nombre: mapaClientes.get(s.cliente_id) || 'Sin cliente',
        pm_id: s.pm_responsable || '',
        pm_nombre: pmInfo ? pmInfo.nombre : 'Sin PM asignado',
        tarifa_cliente: tarifa,
        horas_contratadas: horasContratadas,
        ventas_proyectadas: ventasProyectadasCentavos / 100,
        fecha_inicio: s.fecha_inicio || null,
        fecha_fin: s.fecha_fin || null,
        consultores_asignados: asignadosPorServicio.get(s.id) || [],
      };
    });

    const mapaServicios = new Map(servicios.map((s) => [s.id, s]));

    const registros = registrosRaw
      .filter((r) => mapaServicios.has(r.servicio_id))
      .map((r) => {
        const servicio = mapaServicios.get(r.servicio_id);
        const consultor = mapaUsuarios.get(r.consultor_id);
        const estado = (r.estado || '').toLowerCase().trim();
        const horas = Number(r.horas || 0);
        const esFacturable = Boolean(r.es_facturable);
        const fecha = String(r.fecha || '').slice(0, 10);
        const mes = fecha.slice(0, 7);

        let ingreso = 0;
        let costo = 0;
        let estadoCosto = 'no_aplica';

        if (estado === 'aprobado') {
          if (esFacturable) {
            ingreso = horas * servicio.tarifa_cliente;
          }

          const listaCostos = costosPorColaborador.get(r.consultor_id) || [];
          const aplicables = listaCostos.filter(
            (c) =>
              c.fecha_inicio <= fecha &&
              (!c.fecha_fin || c.fecha_fin >= fecha)
          );

          if (aplicables.length === 1) {
            costo = horas * Number(aplicables[0].costo_hora);
            estadoCosto = 'ok';
          } else if (aplicables.length === 0) {
            costo = null;
            estadoCosto = 'sin_costo';
          } else {
            costo = null;
            estadoCosto = 'solapado';
          }
        }

        return {
          id: r.id,
          servicio_id: r.servicio_id,
          cliente_id: servicio.cliente_id,
          pm_id: servicio.pm_id,
          consultor_id: r.consultor_id,
          consultor_nombre: consultor ? consultor.nombre : 'Consultor',
          fecha,
          mes,
          horas,
          es_facturable: esFacturable,
          estado,
          ingreso,
          costo,
          estado_costo: estadoCosto,
        };
      });

    const pms = usuariosRaw
      .filter((u) => (u.rol || '').toLowerCase().trim() === 'pm')
      .map((u) => ({ id: u.id, nombre: u.nombre }));

    const consultores = usuariosRaw
      .filter((u) => (u.rol || '').toLowerCase().trim() === 'consultor')
      .map((u) => ({ id: u.id, nombre: u.nombre }));

    const clientes = clientesRaw.map((c) => ({
      id: c.id,
      nombre: c.nombre,
    }));

    return res.json({
      catalogos: {
        clientes,
        pms,
        consultores,
      },
      servicios,
      registros,
      consultado_en: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error consultando dashboard gerencial:', error.message);
    return res.status(500).json({
      error: 'No se pudo cargar la información consolidada del dashboard.',
    });
  }
});

module.exports = router;