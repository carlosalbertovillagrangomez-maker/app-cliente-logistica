<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

final class WebhookService
{
    public function __construct(private readonly Config $config, private readonly Repository $repository, private readonly PaymentProvider $stripe) {}
    public static function verifySignature(string $raw, string $signature, string $secret, ?int $now = null): array
    {
        requireThat(strlen($raw) <= 131072 && strlen($signature) <= 4096 && str_starts_with($secret, 'whsec_'), 400, 'Webhook inválido');
        $time = null; $signatures = [];
        foreach (explode(',', $signature) as $part) {
            $parts = explode('=', trim($part), 2);
            if (count($parts) !== 2) { continue; }
            if ($parts[0] === 't') { requireThat($time === null && preg_match('/^[0-9]{1,12}$/D', $parts[1]) === 1, 400, 'Fecha de firma inválida'); $time = (int) $parts[1]; }
            if ($parts[0] === 'v1' && preg_match('/^[a-f0-9]{64}$/D', $parts[1]) === 1) { $signatures[] = $parts[1]; }
        }
        requireThat(is_int($time) && abs(($now ?? time()) - $time) <= 300, 400, 'Firma de webhook vencida');
        $expected = hash_hmac('sha256', $time . '.' . $raw, $secret); $valid = false;
        foreach ($signatures as $value) { $valid = hash_equals($expected, $value) || $valid; }
        requireThat($valid, 400, 'Firma de webhook incorrecta');
        $event = jsonObject($raw);
        requireThat(($event['livemode'] ?? true) === false && is_string($event['id'] ?? null) && preg_match('/^evt_[A-Za-z0-9_]{6,160}$/D', $event['id']) === 1, 400, 'Evento LIVE o identificador inválido');
        return $event;
    }
    public function handle(string $raw, string $signature): array
    {
        $event = self::verifySignature($raw, $signature, $this->config->value('stripeWebhookSecret', ''));
        if ($this->repository->get('stripeWebhookEvents', $event['id'], false) !== null) { return ['received' => true,'duplicate' => true]; }
        $type = $event['type'] ?? ''; $object = $event['data']['object'] ?? [];
        $isPayment = str_starts_with($type, 'payment_intent.');
        $isRefund = in_array($type, ['charge.refunded','refund.created','refund.updated','refund.failed','charge.refund.updated'], true);
        $isDispute = str_starts_with($type, 'charge.dispute.');
        $isReversal = $type === 'transfer.reversed';
        if (!$isPayment && !$isRefund && !$isDispute && !$isReversal) { return ['received' => true,'ignored' => true]; }
        $piId = $isPayment ? ($object['id'] ?? null) : ($object['payment_intent'] ?? null);
        if ($isReversal) {
            $trip = $object['metadata']['tripId'] ?? null;
            if (!is_string($trip)) { return ['received' => true,'ignored' => true]; }
            $linkedOrder = $this->repository->get('stripeOrders', safeId($trip), false);
            if ($linkedOrder === null || ($linkedOrder->data['settlementTransferId'] ?? '') !== ($object['id'] ?? '')) { return ['received' => true,'ignored' => true]; }
            $piId = $linkedOrder->data['paymentIntentId'];
        }
        if (!is_string($piId) && is_string($object['charge'] ?? null)) {
            $charge = $this->stripe->request('GET', '/v1/charges/' . safeId($object['charge'], 'ch_')); $piId = $charge['payment_intent'] ?? null;
        }
        if (!is_string($piId)) { return ['received' => true,'ignored' => true]; }
        $payment = $this->stripe->request('GET', '/v1/payment_intents/' . safeId($piId, 'pi_'));
        $tripId = $payment['metadata']['tripId'] ?? null;
        if (!is_string($tripId)) { return ['received' => true,'ignored' => true]; }
        requireThat(($payment['livemode'] ?? true) === false && ($payment['currency'] ?? '') === 'mxn' && ($payment['capture_method'] ?? '') === 'manual' && empty($payment['transfer_data']), 400, 'Pago incompatible con TEST');
        $dispute = $isDispute ? $this->stripe->request('GET', '/v1/disputes/' . safeId($object['id'] ?? null, 'dp_')) : null;
        for ($attempt = 0; $attempt < 3; $attempt++) {
            if ($this->repository->get('stripeWebhookEvents', $event['id'], false) !== null) { return ['received' => true,'duplicate' => true]; }
            $order = $this->repository->get('stripeOrders', safeId($tripId), false);
            if ($order === null) { return ['received' => true,'ignored' => true]; }
            requireThat(!empty($order->data['paymentIntentId']), 503, 'Orden aún en confirmación; Stripe debe reintentar');
            if ($order->data['paymentIntentId'] !== $piId || ($payment['metadata']['clientId'] ?? '') !== ($order->data['clientId'] ?? '') ||
                ($payment['metadata']['driverId'] ?? '') !== ($order->data['driverId'] ?? '') || ($payment['metadata']['policy'] ?? '') !== Pricing::VERSION) { return ['received' => true,'ignored' => true]; }
            $fields = ['providerStatus' => $payment['status'],'providerUpdatedAt' => timestamp(),'lastStripeEventId' => $event['id']];
            if ($isRefund || $isReversal || $isDispute) {
                $fields['financialHold'] = $isDispute ? 'dispute_reconciliation_required' : ($isReversal ? 'transfer_reversal_review' : 'refund_reconciliation_required');
                $fields['state'] = $isDispute ? 'disputed' : ($order->data['state'] ?? 'reconciliation_required');
                $fields['reconciliationRequired'] = true;
                if ($isDispute) { $fields += ['disputeHold' => true,'lastDisputeId' => $dispute['id'],'disputeStatus' => $dispute['status']]; }
            } elseif (empty($order->data['financialHold']) && empty($order->data['disputeHold'])) {
                $fields['state'] = match ($payment['status']) {
                    'succeeded' => !empty($order->data['settlementTransferId']) ? 'allocated_to_driver' : 'captured_pending_settlement',
                    'requires_capture' => 'authorized','canceled' => 'canceled','requires_payment_method' => 'failed','processing' => 'processing',default => 'pending'
                };
            }
            if ($payment['status'] === 'succeeded') {
                $captured = cents($payment['amount_received'] ?? null, 1);
                $fields += ['paidAt' => $order->data['paidAt'] ?? timestamp(),'capturedCents' => $captured];
                if ($captured !== ($order->data['finalBaseFareCents'] ?? null) || $captured > $order->data['totalCents']) {
                    $fields['financialHold'] = 'capture_amount_review'; $fields['state'] = 'reconciliation_required';
                }
            }
            $writes = [$order->write($fields), ['collection' => 'stripeWebhookEvents','id' => $event['id'],'version' => null,
                'fields' => ['type' => $type,'tripId' => $tripId,'paymentIntentId' => $piId,'processedAt' => timestamp()]]];
            if ($dispute !== null) {
                $previous = $this->repository->get('stripeDisputes', safeId($dispute['id'], 'dp_'), false);
                $data = ['tripId' => $tripId,'paymentIntentId' => $piId,'status' => $dispute['status'],'amountCents' => cents($dispute['amount'] ?? null),
                    'lastEventId' => $event['id'],'reconciliationRequired' => true,'updatedAt' => timestamp()];
                $writes[] = $previous?->write($data) ?? ['collection' => 'stripeDisputes','id' => $dispute['id'],'version' => null,'fields' => $data];
            }
            try { $this->repository->commit($writes); return ['received' => true]; }
            catch (ApiError $error) { if ($error->status !== 409 || $attempt === 2) { throw $error; } }
        }
        throw new ApiError(503, 'Webhook pendiente; Stripe debe reintentar');
    }
}
