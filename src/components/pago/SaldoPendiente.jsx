import { useEffect, useRef, useState } from 'react'
import { Button, Input, Modal, QRCode, Spin, message } from 'antd'
import {
  CheckCircleFilled,
  ClockCircleOutlined,
  CopyOutlined,
  CreditCardOutlined,
  CustomerServiceOutlined,
  DownloadOutlined,
  KeyOutlined,
  LockFilled,
  QrcodeOutlined,
  ReloadOutlined,
  WalletFilled,
} from '@ant-design/icons'
import { buscarPedidoDeIdentidad, generarQrSaldo, pagarConCulqi } from '../../services/trackingService'
import { pedirClaveUnaVez } from '../../services/claveRecojo'
import montosDelPedido from './montosDelPedido'
import { abrirCheckoutCulqi, autenticar3DS, prepararCulqi } from './culqiCheckout'
import { useSoporteChat } from '../chat/soporteChatContext'

const POLL_MS = 10000
const POLL_CERRADO_MS = 30000

const MENSAJE_SOLICITAR_CCI = 'Quiero solicitar el CCI para realizar mi pago pendiente'

const money = (value) => `S/ ${Number(value || 0).toFixed(2)}`

// El correo con que pagó la última vez, para no pedírselo de nuevo.
const EMAIL_GUARDADO = 'zazu-tracking-email-pago'

function leerEmailGuardado() {
  try {
    return localStorage.getItem(EMAIL_GUARDADO) ?? ''
  } catch {
    return ''
  }
}

function guardarEmail(email) {
  try {
    localStorage.setItem(EMAIL_GUARDADO, email)
  } catch {
    // Sin almacenamiento (modo privado): no pasa nada, se vuelve a pedir.
  }
}

// Una opción de "Elige cómo pagar": tarjeta con radio, como un botón de radio.
function OpcionDePago({ activa, onSelect, icono, titulo, etiqueta, detalle }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={activa}
      onClick={onSelect}
      className={`flex w-full cursor-pointer items-center gap-3 rounded-xl border-2 bg-white p-3 text-left transition-colors ${
        activa ? 'border-[#560591] bg-violet-50!' : 'border-gray-200 hover:border-violet-300'
      }`}
    >
      <span
        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
          activa ? 'border-[#560591]' : 'border-gray-300'
        }`}
      >
        {activa && <span className="h-2.5 w-2.5 rounded-full bg-[#560591]" />}
      </span>
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-xl ${
          activa ? 'bg-white text-[#560591]' : 'bg-gray-100 text-gray-500'
        }`}
      >
        {icono}
      </span>
      <span className="min-w-0">
        <span className="flex flex-wrap items-center gap-2">
          <span className="text-[15px] font-semibold text-gray-900">{titulo}</span>
          {etiqueta && (
            <span className="rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-[#560591]">
              {etiqueta}
            </span>
          )}
        </span>
        <span className="block text-[13px] leading-snug text-gray-600">{detalle}</span>
      </span>
    </button>
  )
}

async function copiarCci(cci) {
  try {
    await navigator.clipboard.writeText(cci)
    message.success('CCI copiado')
  } catch {
    message.info(`Copia el CCI: ${cci}`)
  }
}

function Fila({ label, valor }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="text-gray-500">{label}</span>
      <span className="font-semibold text-gray-900">{valor}</span>
    </div>
  )
}

function secondsLeft(expiresAt) {
  if (!expiresAt) return 0
  return Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000))
}

function countdown(seconds) {
  const horas = Math.floor(seconds / 3600)
  const minutos = Math.floor((seconds % 3600) / 60)
  const resto = seconds % 60
  return [horas, minutos, resto].map((parte) => String(parte).padStart(2, '0')).join(':')
}

// El pago con QR de Ligo Pay. El estado (si ya hay un QR vigente, si ya se
// pagó, el monto) viene siempre dentro de `pedido.ligo_payment` — lo arma
// TrackingPublicController::ligoPaymentState() en cada /public/tracking — así
// que este componente no guarda su propia copia del pago: solo pide generar
// uno nuevo cuando hace falta y, mientras el modal está abierto, vuelve a
// consultar el tracking para enterarse cuando Ligo confirma el pago.
export default function SaldoPendiente({ pedido, identidad, onPedidoUpdate }) {
  const soporte = useSoporteChat()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const qrContainerRef = useRef(null)
  // La clave de recojo de Shalom, pedida sola con el pago confirmado y la
  // ventana abierta: null mientras llega, y después la respuesta tal cual de
  // pedirClaveDeRecojo ({ ok, clave } o { ok: false, mensaje }).
  const [clave, setClave] = useState(null)
  // Con qué paga: 'ligo' (QR) o 'culqi' (tarjeta o Yape). La ventana abierta
  // muestra el QR o el pago con Culqi según esto.
  const [metodo, setMetodo] = useState('ligo')
  const [email, setEmail] = useState(leerEmailGuardado)
  const [procesandoCulqi, setProcesandoCulqi] = useState(false)
  const [errorCulqi, setErrorCulqi] = useState('')

  const pago = pedido.ligo_payment ?? {}
  // Culqi solo viene si en Zazu hay un medio de Culqi activo (Medios de Pago).
  const culqi = pedido.culqi_payment
  const culqiDisponible = Boolean(culqi?.enabled && culqi.status === 'disponible' && culqi.public_key)
  const ligoDisponible = pago.enabled !== false && pago.status !== 'no_disponible'
  // Sin QR de Ligo pero con Culqi, Culqi es la única forma de pagar.
  const metodoElegido = culqiDisponible && (metodo === 'culqi' || !ligoDisponible) ? 'culqi' : 'ligo'
  const ofreceElegir = culqiDisponible && ligoDisponible
  const monto = Number(pago.amount ?? pedido.saldo_pendiente ?? 0)
  const cci = pago.cci
  const pagado = pago.status === 'pagado'
  const errorLigo = pago.error
  // `remaining` se deriva de `pago.expires_at` en cada render — nunca se
  // sincroniza en un efecto — y `tick` solo fuerza un re-render por segundo
  // mientras el QR está vigente, para que la cuenta regresiva se vea avanzar.
  const [, setTick] = useState(0)
  const remaining = secondsLeft(pago.expires_at)
  const qrVigente = !errorLigo && pago.status === 'vigente' && Boolean(pago.qr_value) && remaining > 0

  useEffect(() => {
    if (!open || !qrVigente) return undefined
    const timer = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(timer)
  }, [open, qrVigente])

  // Ligo confirma el pago por webhook, no hay forma de que este tab se entere
  // solo: mientras haya un QR vigente se vuelve a consultar el tracking (mismo
  // endpoint que ya usa App.jsx para el polling de "en ruta") para detectar el
  // cambio de estado. Cada 10s con el modal abierto y cada 30s con el modal
  // cerrado: el cliente suele cerrarlo para ir a su app del banco, y sin esto
  // la tarjeta seguía en "Pagar" hasta que recargaba la página.
  useEffect(() => {
    if (!qrVigente || (!identidad?.codigo && !identidad?.token)) return undefined

    const polling = setInterval(async () => {
      let actualizado
      try {
        actualizado = await buscarPedidoDeIdentidad(identidad)
        onPedidoUpdate?.(actualizado)
      } catch {
        // Un fallo temporal de la consulta no debe tumbar un QR que sigue vigente.
        return
      }
    }, open ? POLL_MS : POLL_CERRADO_MS)

    return () => clearInterval(polling)
  }, [open, qrVigente, identidad, onPedidoUpdate])

  // En Shalom, pagar es justamente lo que libera la clave de recojo: con la
  // ventana abierta y el pago confirmado se pide acá, para que aparezca en la
  // pantalla de "Pago realizado". Aparte del polling de arriba a propósito: el
  // pago puede detectarlo también el refresco general de la página (en ruta), y
  // en ese caso el polling de acá ya se habría cortado sin pedirla.
  //
  // Es la misma consulta que la fila "Clave de recojo" de la tarjeta, que se
  // desbloquea en el mismo momento: comparten el resultado para no gastar dos
  // intentos del límite de la clave.
  useEffect(() => {
    if (!open || !pagado || !pedido.es_shalom || !identidad) return undefined
    let vigente = true
    pedirClaveUnaVez(identidad).then((resultado) => {
      if (vigente) setClave(resultado)
    })
    return () => {
      vigente = false
    }
  }, [open, pagado, pedido.es_shalom, identidad])

  async function generar() {
    if (!identidad?.codigo && !identidad?.token) {
      setError('Vuelve a buscar tu pedido para poder generar el QR.')
      return
    }

    setLoading(true)
    setError('')

    try {
      const generado = await generarQrSaldo(identidad)
      onPedidoUpdate?.({
        ...pedido,
        saldo_pendiente: generado.amount,
        ligo_payment: { ...pago, ...generado },
      })
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  function abrir() {
    setOpen(true)
    setError('')
    setErrorCulqi('')
    if (metodoElegido === 'ligo' && !qrVigente && !pagado) generar()
  }

  // Tras el pago con Culqi se vuelve a consultar el pedido: trae el pago y la
  // clave liberada. Si esa consulta falla, se marca acá lo que ya sabemos.
  async function alPagarConCulqi() {
    try {
      onPedidoUpdate?.(await buscarPedidoDeIdentidad(identidad))
    } catch {
      onPedidoUpdate?.({
        ...pedido,
        saldo_pendiente: 0,
        por_pagar: 0,
        ligo_payment: { ...pago, status: 'pagado', amount: 0, paid_with: 'culqi' },
        culqi_payment: culqi ? { ...culqi, status: 'pagado' } : culqi,
        clave_recojo: pedido.clave_recojo ? { estado: 'liberada' } : pedido.clave_recojo,
      })
    }
  }

  async function cobrarConCulqi(tokenId, deviceId, auth3ds) {
    const resultado = await pagarConCulqi(identidad, {
      token_id: tokenId,
      email: email.trim(),
      monto: culqi.amount,
      device_id: deviceId,
      authentication_3DS: auth3ds,
    })

    if (resultado.status === 'review' && !auth3ds) {
      // La validación del banco abre su propia ventana: la nuestra se aparta
      // mientras tanto para no taparla.
      setOpen(false)
      let parametros
      try {
        parametros = await autenticar3DS({ tokenId, monto: culqi.amount, email: email.trim() })
      } finally {
        setOpen(true)
      }
      return cobrarConCulqi(tokenId, deviceId, parametros)
    }
    if (resultado.status !== 'paid') {
      throw new Error('Tu banco no pudo validar la compra. Intenta con otra tarjeta o paga con QR.')
    }
    return resultado
  }

  async function pagarConTarjeta(event) {
    event.preventDefault()
    if (!identidad?.codigo && !identidad?.token) {
      setErrorCulqi('Vuelve a buscar tu pedido para poder pagar.')
      return
    }

    const correo = email.trim()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) {
      setErrorCulqi('Escribe un correo válido.')
      return
    }

    guardarEmail(correo)
    setErrorCulqi('')
    setProcesandoCulqi(true)

    let deviceId = null
    try {
      deviceId = await prepararCulqi(culqi.public_key)
    } catch (err) {
      setErrorCulqi(err.message)
      setProcesandoCulqi(false)
      return
    }

    // El formulario de Culqi es su propia ventana: la nuestra se cierra para no
    // taparlo ni quitarle el foco, y vuelve con el resultado.
    setOpen(false)
    abrirCheckoutCulqi({
      publicKey: culqi.public_key,
      monto: culqi.amount,
      titulo: culqi.business_name ?? 'ZAZU',
      email: correo,
      yape: culqi.yape,
      alObtenerToken: async (tokenId) => {
        setOpen(true)
        setProcesandoCulqi(true)
        try {
          await cobrarConCulqi(tokenId, deviceId)
          await alPagarConCulqi()
        } catch (err) {
          setErrorCulqi(err.message)
          // El saldo cambió o ya estaba pagado: se trae el pedido al día.
          if (['ya_pagado', 'monto_cambio'].includes(err.code)) {
            buscarPedidoDeIdentidad(identidad).then((p) => onPedidoUpdate?.(p)).catch(() => {})
          }
        } finally {
          setProcesandoCulqi(false)
        }
      },
      alFallar: (mensaje) => {
        setErrorCulqi(mensaje)
        setOpen(true)
      },
    })
    // El formulario de Culqi ya está a la vista: si lo cierra, puede volver a intentar.
    setProcesandoCulqi(false)
  }

  function descargarQr() {
    const canvas = qrContainerRef.current?.querySelector('canvas')
    if (!canvas) {
      message.error('No se pudo preparar el QR para descargar.')
      return
    }

    const link = document.createElement('a')
    link.href = canvas.toDataURL('image/png')
    link.download = 'zazu-pago-qr.png'
    link.click()
  }

  if (monto <= 0 && !pagado) return null

  // Lo que falta es lo mismo que cobra el QR (`pago.amount`), para que el
  // monto de la tarjeta y el del botón nunca se contradigan.
  const { total } = montosDelPedido(pedido)
  const porPagar = pagado ? 0 : monto
  const yaPagado = Math.max(0, total - porPagar)

  let subtitulo = 'Págalo ahora y recibe tu pedido sin pendientes'
  if (pagado) subtitulo = 'Tu pedido ya no tiene saldo pendiente'
  else if (errorLigo) subtitulo = 'Ligo no validó el pago; la clave sigue bloqueada'
  else if (pedido.es_shalom) subtitulo = 'Págalo para ver tu clave de recojo'
  else if (culqiDisponible) subtitulo = 'Págalo ahora o al recibir tu pedido'

  const pagadoConCulqi = pago.paid_with === 'culqi'

  return (
    <>
      <div
        className={`rounded-2xl border bg-white p-4 shadow-sm ${
          pagado ? 'border-emerald-200' : 'border-violet-200'
        }`}
      >
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xl ${
              pagado ? 'bg-emerald-50 text-emerald-600' : 'bg-violet-100 text-[#560591]'
            }`}
          >
            {pagado ? <CheckCircleFilled /> : <WalletFilled />}
          </span>
          <div className="min-w-0">
            <p className="mb-0.5 text-[15px] font-semibold text-gray-900">
              {pagado ? 'Pago completado' : 'Tienes un saldo por pagar'}
            </p>
            <p className="mb-0 text-[13px] leading-snug text-gray-600">{subtitulo}</p>
          </div>
        </div>

        {errorLigo && (
          <div role="alert" aria-live="polite" className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
            <p className="mb-1 font-semibold">Ligo no validó este pago</p>
            <p className="mb-1">{errorLigo}</p>
            <p className="mb-0 text-xs">No vuelvas a pagar todavía. Contacta a soporte para revisar el ingreso.</p>
          </div>
        )}

        <div className={`mt-4 rounded-xl p-3.5 ${pagado ? 'bg-emerald-50' : 'bg-violet-50'}`}>
          {total > 0 && (
            <div
              className={`mb-3 flex flex-col gap-1.5 border-b pb-3 ${
                pagado ? 'border-emerald-200' : 'border-violet-200'
              }`}
            >
              <Fila label="Total del pedido" valor={money(total)} />
              <Fila label={pagado ? 'Pagado' : 'Ya pagaste'} valor={money(yaPagado)} />
            </div>
          )}
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-gray-900">
              {pagado ? 'Saldo pendiente' : 'Por pagar'}
            </span>
            <span className={`text-2xl font-bold ${pagado ? 'text-emerald-700' : 'text-[#560591]'}`}>
              {money(porPagar)}
            </span>
          </div>
        </div>

        {!pagado && !errorLigo && ofreceElegir && (
          <div className="mt-4">
            <p className="mb-2 text-sm font-semibold text-gray-900">Elige cómo pagar</p>
            <div role="radiogroup" aria-label="Elige cómo pagar" className="flex flex-col gap-2">
              <OpcionDePago
                activa={metodoElegido === 'ligo'}
                onSelect={() => setMetodo('ligo')}
                icono={<QrcodeOutlined />}
                titulo="Ligo Pay"
                etiqueta="Más usado"
                detalle="QR · Yape, Plin o app bancaria"
              />
              <OpcionDePago
                activa={metodoElegido === 'culqi'}
                onSelect={() => setMetodo('culqi')}
                icono={<CreditCardOutlined />}
                titulo="Culqi"
                detalle="Tarjeta de crédito o débito"
              />
            </div>
          </div>
        )}

        {!pagado && metodoElegido === 'ligo' && cci && (
          <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-gray-50 p-3">
            <div className="min-w-0">
              <p className="mb-1 text-xs font-medium text-gray-600">CCI para transferencias</p>
              <p className="mb-0 break-all font-mono text-sm font-semibold tracking-wide text-gray-900">{cci}</p>
            </div>
            <button
              type="button"
              onClick={() => copiarCci(cci)}
              className="flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border-0 bg-transparent px-2 py-1 text-sm font-semibold text-violet-700 hover:bg-violet-100"
            >
              <CopyOutlined /> Copiar
            </button>
          </div>
        )}

        {!pagado && metodoElegido === 'ligo' && porPagar > 500 && (
          <div role="note" className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
            <p className="mb-0 font-medium">
              Por montos mayores a S/ 500, realiza el pago mediante transferencia al CCI de ZAZU.
              {cci ? <> Usa el CCI mostrado arriba.</> : ' Comunícate con soporte para solicitar el CCI.'}
            </p>
            {/* Sin CCI a la vista: un clic abre el chat con la solicitud ya enviada. */}
            {!cci && soporte?.abrirConMensaje && (
              <Button
                block
                icon={<CustomerServiceOutlined />}
                onClick={() => soporte.abrirConMensaje(MENSAJE_SOLICITAR_CCI)}
                className="mt-3 h-10! rounded-lg! border-amber-300! bg-white! font-semibold! text-amber-900! hover:border-amber-400! hover:bg-amber-100!"
              >
                Solicitar el CCI
              </Button>
            )}
          </div>
        )}

        {pagado ? (
          <p className="mt-3 mb-0 text-center text-xs text-gray-500">
            Método de pago: {pagadoConCulqi ? 'Culqi (tarjeta o Yape)' : 'QR'}
          </p>
        ) : errorLigo ? null : metodoElegido === 'culqi' ? (
          <>
            <Button
              type="primary"
              block
              icon={<CreditCardOutlined />}
              onClick={abrir}
              className="mt-4 h-12! rounded-xl! bg-[#560591]! text-base! font-semibold! hover:bg-violet-800!"
            >
              Pagar {money(culqi.amount)} con tarjeta
            </Button>
            <p className="mt-3 mb-0 flex items-center justify-center gap-1 text-[11px] text-gray-500">
              <LockFilled /> Pago seguro procesado por Culqi
            </p>
          </>
        ) : (
          <>
            <Button
              type="primary"
              block
              icon={<QrcodeOutlined />}
              onClick={abrir}
              className="mt-4 h-12! rounded-xl! bg-[#560591]! text-base! font-semibold! hover:bg-violet-800!"
            >
              Pagar {money(porPagar)} con QR
            </Button>
            <p className="mt-3 mb-0 flex items-center justify-center gap-1 text-[11px] text-gray-500">
              <LockFilled /> Pago seguro con QR desde tu app bancaria
            </p>
          </>
        )}
      </div>

      <Modal open={open} onCancel={() => setOpen(false)} footer={null} centered title="Pagar saldo pendiente">
        {!pagado && metodoElegido === 'culqi' && culqiDisponible && (
          <form onSubmit={pagarConTarjeta} className="flex flex-col gap-3 py-3">
            <div className="rounded-xl bg-violet-50 p-4 text-center">
              <p className="mb-0.5 text-sm text-gray-600">Pagas a {culqi.business_name ?? 'ZAZU'}</p>
              <div className="text-3xl font-bold text-[#560591]">{money(culqi.amount)}</div>
            </div>
            <label htmlFor="culqi-email" className="text-sm font-semibold text-gray-900">
              Tu correo (para la constancia de pago)
            </label>
            <Input
              id="culqi-email"
              type="email"
              size="large"
              autoComplete="email"
              placeholder="tucorreo@ejemplo.com"
              value={email}
              disabled={procesandoCulqi}
              onChange={(e) => {
                setEmail(e.target.value)
                setErrorCulqi('')
              }}
            />
            {errorCulqi && (
              <div role="alert" aria-live="polite" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                {errorCulqi}
              </div>
            )}
            <Button
              type="primary"
              htmlType="submit"
              block
              icon={<CreditCardOutlined />}
              loading={procesandoCulqi}
              className="h-12! rounded-xl! bg-[#560591]! text-base! font-semibold! hover:bg-violet-800!"
            >
              {procesandoCulqi ? 'Confirmando tu pago…' : `Pagar ${money(culqi.amount)}`}
            </Button>
            <p className="mb-0 text-center text-xs text-gray-500">
              Tarjeta de crédito o débito{culqi.yape ? ' o Yape' : ''}. Tus datos de tarjeta no pasan por Zazu.
            </p>
            <p className="mb-0 flex items-center justify-center gap-1 text-[11px] text-gray-500">
              <LockFilled /> Pago seguro procesado por Culqi
            </p>
          </form>
        )}

        {metodoElegido === 'ligo' && loading && (
          <div className="py-12 text-center">
            <Spin size="large" />
          </div>
        )}

        {metodoElegido === 'ligo' && !loading && qrVigente && !pagado && (
          <div className="flex flex-col items-center py-4 text-center">
            <div ref={qrContainerRef}>
              <QRCode value={pago.qr_value} size={220} errorLevel="H" bordered={false} type="canvas" />
            </div>
            <h3 className="mt-4 mb-1 text-lg font-bold">Escanea y paga a {pago.business_name ?? 'ZAZU'}</h3>
            <div className="text-2xl font-bold text-violet-700">{money(monto)}</div>
            <Button icon={<DownloadOutlined />} onClick={descargarQr} className="mt-4 rounded-lg! font-semibold!">
              Descargar QR
            </Button>
            <div className="mt-3 rounded-full bg-violet-50 px-3 py-1.5 text-sm font-semibold text-violet-700">
              <ClockCircleOutlined /> Vence en {countdown(remaining)}
            </div>
            <p className="mt-3 mb-0 text-xs text-gray-500">La confirmación se actualizará automáticamente.</p>
          </div>
        )}

        {metodoElegido === 'ligo' && !loading && !qrVigente && !pagado && (
          <div className="py-5 text-center">
            {errorLigo ? (
              <div role="alert" aria-live="polite" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-left text-sm text-rose-800">
                <p className="mb-1 font-semibold">Ligo no validó este pago</p>
                <p className="mb-1">{errorLigo}</p>
                <p className="mb-0">No vuelvas a pagar todavía. Contacta a soporte para revisar el ingreso.</p>
              </div>
            ) : (
              <>
                <p>{error || 'El QR venció o todavía no pudo generarse.'}</p>
                <Button type="primary" icon={<ReloadOutlined />} onClick={generar}>
                  Generar un nuevo QR
                </Button>
              </>
            )}
          </div>
        )}

        {(metodoElegido === 'culqi' || !loading) && pagado && (
          <div className="py-10 text-center text-emerald-700">
            <CheckCircleFilled className="text-5xl" />
            <h3 className="mt-3 text-lg font-bold">Pago realizado</h3>
            <p>Tu pedido ya no tiene saldo pendiente.</p>

            {pedido.es_shalom && (
              <div className="mt-6 rounded-2xl bg-violet-50 p-5 text-gray-700">
                <p className="mb-3 flex items-center justify-center gap-2 text-sm font-semibold text-gray-900">
                  <KeyOutlined /> Tu clave de recojo
                </p>

                {!clave && <Spin />}

                {clave?.ok && (
                  <>
                    <div className="text-4xl font-bold tracking-widest text-violet-700">{clave.clave}</div>
                    <p className="mt-2 mb-0 text-xs font-semibold text-gray-500">
                      Muéstrala en la agencia junto a tu documento
                    </p>
                  </>
                )}

                {clave && !clave.ok && <p className="mb-0 text-sm text-gray-600">{clave.mensaje}</p>}
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  )
}
