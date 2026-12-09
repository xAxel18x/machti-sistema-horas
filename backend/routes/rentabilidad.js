const express = require('express');
const supabase = require('../config/supabase');

const router = express.Router();
const TAMANO_PAGINA = 100;

router.get('/', async (req, res) => {
  res.set('Cache-Control', 'no-store');

  try {
    const servicios = [];
    let desde = 0;

    while (true) {
      const { data, error } = await supabase
        .rpc('calcular_rentabilidad_servicios')
        .order('cliente_nombre', { ascending: true })
        .order('servicio_nombre', { ascending: true })
        .order('servicio_id', { ascending: true })
        .range(desde, desde + TAMANO_PAGINA - 1);

      if (error) throw error;

      if (!Array.isArray(data)) {
        throw new Error('El cálculo no devolvió un listado válido.');
      }

      servicios.push(...data);

      if (data.length < TAMANO_PAGINA) break;

      desde += TAMANO_PAGINA;
    }

    return res.json({
      servicios,
      consultado_en: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error consultando rentabilidad:', error.message);

    return res.status(500).json({
      error: 'No se pudo consultar la rentabilidad de los servicios.',
    });
  }
});

module.exports = router;