// Culqi Checkout (tarjeta o Yape) y Culqi3DS, cargados solo cuando el cliente
// elige pagar con Culqi. El navegador solo obtiene el token: el cargo lo hace el
// backend con la llave privada (ver CobroCulqi en Zazu).
const CHECKOUT_JS = 'https://js.culqi.com/checkout-js'
const CULQI_3DS_JS = 'https://3ds.culqi.com'

const scripts = {}

function cargarScript(src) {
  scripts[src] ??= new Promise((resolve, reject) => {
    const el = document.createElement('script')
    el.src = src
    el.async = true
    el.onload = resolve
    el.onerror = () => {
      delete scripts[src]
      el.remove()
      reject(new Error('No se pudo cargar Culqi. Revisa tu conexión e inténtalo otra vez.'))
    }
    document.head.appendChild(el)
  })
  return scripts[src]
}

/**
 * Carga Culqi Checkout (y Culqi3DS si se puede) y devuelve el id del dispositivo
 * para el antifraude, o null si 3DS no cargó.
 */
export async function prepararCulqi(publicKey) {
  await Promise.all([cargarScript(CHECKOUT_JS), cargarScript(CULQI_3DS_JS).catch(() => null)])

  if (!window.Culqi3DS) return null
  try {
    window.Culqi3DS.publicKey = publicKey
    window.Culqi3DS.reset?.()
    return (await window.Culqi3DS.generateDevice()) ?? null
  } catch {
    return null
  }
}

/**
 * Abre el formulario de Culqi. `alObtenerToken(tokenId)` recibe el token (tkn_…
 * o ype_…) y `alFallar(mensaje)` cuando Culqi no lo pudo generar. Si el cliente
 * cierra la ventana no se llama a ninguno.
 */
export function abrirCheckoutCulqi({ publicKey, monto, titulo, email, yape, alObtenerToken, alFallar }) {
  const metodos = {
    tarjeta: true,
    yape: Boolean(yape),
    billetera: false,
    bancaMovil: false,
    agente: false,
    cuotealo: false,
  }
  const checkout = new window.CulqiCheckout(publicKey, {
    settings: { title: titulo, currency: 'PEN', amount: Math.round(monto * 100) },
    client: { email },
    options: {
      lang: 'auto',
      installments: false,
      modal: true,
      paymentMethods: metodos,
      paymentMethodsSort: Object.keys(metodos).filter((k) => metodos[k]),
    },
    appearance: {
      menuType: 'sidebar',
      buttonCardPayText: `Pagar S/ ${Number(monto).toFixed(2)}`,
    },
  })

  checkout.culqi = () => {
    if (checkout.token?.id) {
      const tokenId = checkout.token.id
      checkout.close?.()
      alObtenerToken(tokenId)
    } else {
      checkout.close?.()
      alFallar(
        checkout.error?.user_message ||
          checkout.error?.merchant_message ||
          'No se completó el pago. Puedes intentarlo otra vez.',
      )
    }
  }

  checkout.open()
}

/**
 * La tarjeta pide 3DS: el banco valida al cliente. Resuelve con los parámetros
 * de la autenticación para volver a cobrar, o rechaza con el motivo.
 */
export function autenticar3DS({ tokenId, monto, email }) {
  if (!window.Culqi3DS) {
    return Promise.reject(
      new Error('Tu banco pide validar la compra y no se pudo abrir la validación. Intenta con otra tarjeta o paga con QR.'),
    )
  }

  return new Promise((resolve, reject) => {
    function alRecibir(event) {
      if (event.origin !== window.location.origin) return
      const { parameters3DS, error } = event.data || {}
      if (!parameters3DS && !error) return
      window.removeEventListener('message', alRecibir, false)
      if (parameters3DS) resolve(parameters3DS)
      else reject(new Error(typeof error === 'string' ? error : 'Tu banco no pudo validar la compra. Intenta con otra tarjeta o paga con QR.'))
    }

    window.addEventListener('message', alRecibir, false)
    window.Culqi3DS.settings = {
      charge: { totalAmount: Math.round(monto * 100), returnUrl: window.location.href, currency: 'PEN' },
      card: { email },
    }
    window.Culqi3DS.initAuthentication(tokenId)
  })
}
