import { useState } from 'react'
import PublicLayout from './layouts/PublicLayout'
import BuscarPedidoPage from './pages/BuscarPedidoPage'
import SeguimientoPage from './pages/SeguimientoPage'
import AvisoPagoPlinModal from './components/shared/AvisoPagoPlinModal'
import useSeguimientoPedido from './hooks/useSeguimientoPedido'

// La "visita" a la que pertenece el aviso: la entrada al sitio, o cada pedido
// abierto. `identidad` es un objeto nuevo por cada búsqueda exitosa (el polling
// no lo cambia), así que sirve de clave sin depender de los campos del pedido.
const VISITA_INICIO = 'inicio'

/**
 * Dos pantallas y ningún router: mientras no haya pedido se muestra el
 * formulario, y en cuanto hay uno, su seguimiento.
 *
 * No se usa react-router a propósito. Con dos pantallas no aporta, y además
 * chocaría con una decisión deliberada del tracking: la URL se limpia apenas se
 * consume (ver limpiarCodigoDeUrl), para no dejar el código y el DNI del
 * cliente colgados en el historial del navegador.
 */
export default function App() {
  const { pedido, identidad, loading, error, codigoInicial, buscar, volver, actualizarPedido } =
    useSeguimientoPedido()

  // El aviso de pagos se muestra al entrar y otra vez al abrir cada pedido; una
  // vez cerrado para esa visita no vuelve a salir (ni con el polling ni al
  // regresar al formulario).
  const visita = pedido && identidad ? identidad : VISITA_INICIO
  const [avisosCerrados, setAvisosCerrados] = useState(() => new Set())
  const cerrarAviso = () => setAvisosCerrados((previos) => new Set(previos).add(visita))

  return (
    <PublicLayout onVolver={pedido ? volver : undefined} amplio={Boolean(pedido)}>
      {pedido ? (
        <SeguimientoPage
          pedido={pedido}
          identidad={identidad}
          onPedidoUpdate={actualizarPedido}
        />
      ) : (
        <BuscarPedidoPage
          onBuscar={buscar}
          loading={loading}
          error={error}
          codigoInicial={codigoInicial}
        />
      )}
      <AvisoPagoPlinModal open={!avisosCerrados.has(visita)} onClose={cerrarAviso} />
    </PublicLayout>
  )
}
