import { Modal, Button } from 'antd'
import { ExclamationCircleFilled } from '@ant-design/icons'
import { AVISO_PLIN_INTERBANK } from '../../constants/avisos'

/**
 * Aviso de que los pagos por Plin desde Interbank no se están confirmando.
 * Cuándo se abre lo decide App (al entrar y al ver cada pedido); este
 * componente solo pinta el mensaje.
 */
export default function AvisoPagoPlinModal({ open, onClose }) {
  if (!AVISO_PLIN_INTERBANK.activo) return null

  return (
    <Modal open={open} onCancel={onClose} footer={null} centered width={440} destroyOnHidden>
      <div className="pt-2 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-50">
          <ExclamationCircleFilled style={{ fontSize: 30, color: '#d97706' }} />
        </div>
        <p className="mb-3 text-lg font-semibold text-gray-900">{AVISO_PLIN_INTERBANK.titulo}</p>
        <p className="mb-2 text-sm leading-relaxed text-gray-600">
          Los pagos por <strong className="text-gray-900">Plin desde Interbank</strong> están teniendo problemas
          para confirmarse.
        </p>
        <p className="mb-6 text-sm leading-relaxed text-gray-600">
          Te agradeceríamos realizar el pago desde <strong className="text-gray-900">cualquier otro banco</strong>.
        </p>
        <Button type="primary" size="large" block onClick={onClose}>
          Entendido
        </Button>
      </div>
    </Modal>
  )
}
