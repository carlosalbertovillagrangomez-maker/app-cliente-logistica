<?php
declare(strict_types=1);
namespace Triplogix\Neubox;

/** Port of existing handlers/stripe, operations.js and settlement.js; TEST only. */
final class FinancialService
{
    private readonly Operations $operations;
    public function __construct(private readonly Config $config, private readonly Repository $repository, private readonly PaymentProvider $stripe)
    { $this->operations = new Operations($repository, $stripe); }

    private function admin(array $actor): void { requireThat(($actor['admin'] ?? false) === true, 403, 'Se requiere administrador financiero verificado'); }
    private function bound(array $actor, string $collection, string $id): Document
    {
        $binding = $this->repository->get('stripeIdentityBindings', $actor['uid'], false);
        $key = $collection === 'clientes' ? 'clientId' : 'driverId';
        requireThat($binding !== null && ($binding->data['status'] ?? '') === 'verified' && ($binding->data[$key] ?? '') === $id, 403, 'El expediente no pertenece a esta identidad');
        $profile = $this->repository->get($collection, $id);
        MigrationService::active($profile, $collection === 'clientes' ? 'cliente' : 'conductor', $actor['uid']);
        return $profile;
    }
    private function order(string $tripId): array
    {
        $route = $this->repository->get('rutas', $tripId); $order = $this->repository->get('stripeOrders', $tripId);
        requireThat(($order->data['tripId'] ?? '') === $tripId && !empty($order->data['clientId']) && !empty($order->data['driverId']) &&
            ($route->data['clientId'] ?? '') === $order->data['clientId'] && ($route->data['driverId'] ?? '') === $order->data['driverId'] &&
            ($order->data['currency'] ?? '') === 'mxn', 409, 'Viaje y orden de pago no corresponden');
        cents($order->data['totalCents'] ?? null, 1000);
        return [$route, $order];
    }
    private function approved(Document $order): void
    {
        $value = $order->data;
        requireThat(($value['approvedByRole'] ?? '') === 'triplogix_admin' && !empty($value['approvedAt']) && !empty($value['clientAcceptedAt']) &&
            ($value['acceptedRevision'] ?? '') === ($value['quoteRevision'] ?? null) && ($value['quote']['version'] ?? '') === Pricing::VERSION, 409, 'Falta aprobación o aceptación de la tarifa vigente');
        $quote = Pricing::quote(cents($value['baseFareCents'] ?? null, 1000), $this->config->value('pricing', []));
        foreach (['totalCents','driverCents','commissionCents'] as $key) { requireThat(($value[$key] ?? null) === $quote[$key], 409, 'La tarifa cambió; solicita otra aceptación'); }
    }
    private function noHold(Document $order): void
    {
        requireThat(empty($order->data['financialHold']) && empty($order->data['refundPending']) && empty($order->data['disputeHold']), 409, 'Orden retenida por reembolso, disputa o conciliación');
    }
    private function payment(array $payment, Document $order): void
    {
        $value = $order->data;
        requireThat(($payment['livemode'] ?? true) === false && ($payment['currency'] ?? '') === 'mxn' && ($payment['capture_method'] ?? '') === 'manual' &&
            ($payment['metadata']['tripId'] ?? '') === $order->id && ($payment['metadata']['clientId'] ?? '') === $value['clientId'] &&
            ($payment['metadata']['driverId'] ?? '') === $value['driverId'] && ($payment['metadata']['policy'] ?? '') === Pricing::VERSION &&
            empty($payment['transfer_data']) && ($payment['amount'] ?? 0) <= $value['totalCents'], 409, 'Autorización Stripe incompatible con la orden');
    }
    /** Serialize money mutations on a trip, including retries after ambiguous network failures. */
    private function lock(Document $order, string $operation): Document
    {
        requireThat(empty($order->data['activeOperation']) || $order->data['activeOperation'] === $operation, 409, 'Otra operación financiera está pendiente');
        if (empty($order->data['activeOperation'])) { $this->repository->commit([$order->write(['activeOperation' => $operation])]); }
        return $this->repository->get('stripeOrders', $order->id);
    }
    private function finish(string $tripId, string $operation, array $fields): void
    {
        $order = $this->repository->get('stripeOrders', $tripId);
        requireThat(($order->data['activeOperation'] ?? '') === $operation, 409, 'La operación requiere conciliación');
        if (!empty($order->data['financialHold']) || !empty($order->data['disputeHold'])) { unset($fields['state']); }
        if (!empty($order->data['paidAt']) && ($fields['state'] ?? '') === 'capture_requested') { unset($fields['state']); }
        $this->repository->commit([$order->write($fields + ['activeOperation' => null])]);
    }
    public function approveQuote(array $actor, array $input): array
    {
        $this->admin($actor); $trip = safeId($input['tripId'] ?? null); $route = $this->repository->get('rutas', $trip);
        requireThat(in_array($route->data['status'] ?? '', ['Aceptada','Asignada'], true) && !empty($route->data['clientId']) && !empty($route->data['driverId']), 409, 'El viaje debe estar asignado');
        $old = $this->repository->get('stripeOrders', $trip, false);
        requireThat(empty($old?->data['paymentIntentId']) && empty($old?->data['activeOperation']), 409, 'No se puede cambiar una orden en procesamiento');
        $quote = Pricing::quote(cents($input['baseFareCents'] ?? null, 1000), $this->config->value('pricing', [])); $at = timestamp();
        $fields = ['tripId' => $trip,'clientId' => $route->data['clientId'],'driverId' => $route->data['driverId'],
            'quote' => $quote,'baseFareCents' => $quote['baseFareCents'],'totalCents' => $quote['totalCents'],'driverCents' => $quote['driverCents'],
            'commissionCents' => $quote['commissionCents'],'estimatedStripeFeeCents' => $quote['estimatedProcessingCents'],'currency' => 'mxn',
            'approvedBy' => $actor['uid'],'approvedByRole' => 'triplogix_admin','approvedAt' => $at,'quoteRevision' => bin2hex(random_bytes(16)),
            'state' => 'waiting_for_customer_acceptance','clientAcceptedAt' => null,'acceptedRevision' => null];
        $this->repository->commit([$old?->write($fields) ?? ['collection' => 'stripeOrders','id' => $trip,'fields' => $fields,'version' => null]]);
        return ['tripId' => $trip,'quote' => $quote,'approvedAt' => $at,'state' => $fields['state']];
    }
    public function adminOrder(array $actor, array $input): array
    {
        $this->admin($actor); [$route, $order] = $this->order(safeId($input['tripId'] ?? null));
        $allowed = ['tripId','clientId','driverId','state','quote','totalCents','quoteRevision','approvedAt','clientAcceptedAt',
            'paymentIntentId','finalBaseFareCents','finalApprovedAt','capturedCents','actualStripeFeeCents',
            'commissionSettledCents','driverSettledCents','settlementTransferId','paidAt','settledAt','financialHold','refundPending','disputeHold','activeOperation'];
        return array_intersect_key($order->data, array_flip($allowed)) + ['tripId' => $order->id,'routeStatus' => $route->data['status'],'livemode' => false];
    }
    public function quote(array $actor, array $input): array
    {
        $client = safeId($input['clientId'] ?? null); $this->bound($actor, 'clientes', $client);
        [, $order] = $this->order(safeId($input['tripId'] ?? null));
        requireThat($order->data['clientId'] === $client, 403, 'El viaje pertenece a otro cliente');
        return ['tripId' => $order->id,'quote' => $order->data['quote'],'approvedAt' => $order->data['approvedAt'],'state' => $order->data['state']];
    }
    public function acceptQuote(array $actor, array $input): array
    {
        $client = safeId($input['clientId'] ?? null); $this->bound($actor, 'clientes', $client); [, $order] = $this->order(safeId($input['tripId'] ?? null));
        requireThat($order->data['clientId'] === $client, 403, 'El viaje pertenece a otro cliente');
        requireThat(($input['accepted'] ?? false) === true && ($input['totalCents'] ?? null) === $order->data['totalCents'] &&
            ($order->data['approvedByRole'] ?? '') === 'triplogix_admin' && empty($order->data['paymentIntentId']) && empty($order->data['activeOperation']), 409, 'Debes aceptar expresamente la tarifa vigente');
        $at = timestamp(); $this->repository->commit([$order->write(['clientAcceptedAt' => $at,'acceptedRevision' => $order->data['quoteRevision'],'state' => 'accepted_by_client'])]);
        return ['tripId' => $order->id,'clientAcceptedAt' => $at,'amountCents' => $order->data['totalCents'],'currency' => 'mxn'];
    }
    private function customer(array $actor, string $client): string
    {
        $this->bound($actor, 'clientes', $client); $document = $this->repository->get('stripeCustomers', $client, false);
        if ($document !== null) {
            requireThat(($document->data['environment'] ?? '') === 'test', 409, 'El cliente Stripe no es de prueba');
            $customer = $this->stripe->request('GET', '/v1/customers/' . safeId($document->data['customerId'] ?? null, 'cus_'));
        } else {
            $customer = $this->operations->execute('customer', $client, '/v1/customers', ['metadata' => ['triplogixClientId' => $client]], '/v1/customers');
            $this->repository->commit([['collection' => 'stripeCustomers','id' => $client,'version' => null,
                'fields' => ['customerId' => $customer['id'],'clientId' => $client,'environment' => 'test']]]);
        }
        requireThat(empty($customer['deleted']) && ($customer['livemode'] ?? true) === false && ($customer['metadata']['triplogixClientId'] ?? '') === $client, 409, 'Cliente Stripe incompatible');
        return safeId($customer['id'], 'cus_');
    }
    public function setupIntent(array $actor, array $input): array
    {
        $client = safeId($input['clientId'] ?? null); $customer = $this->customer($actor, $client);
        $request = isset($input['requestId']) ? safeId($input['requestId']) : (string) intdiv(time(), 300);
        $result = $this->operations->execute('setup', $client . ':' . $request, '/v1/setup_intents', [
            'customer' => $customer,'payment_method_types' => ['card'],'usage' => 'off_session','metadata' => ['triplogixClientId' => $client]
        ], '/v1/setup_intents');
        requireThat(($result['customer'] ?? '') === $customer, 409, 'Método de pago de otro cliente');
        return ['clientSecret' => $result['client_secret'],'customerId' => $customer,'sandbox' => true];
    }
    private function readyAccount(string $accountId): array
    {
        $account = $this->stripe->request('GET', '/v1/accounts/' . safeId($accountId, 'acct_'));
        requireThat(($account['country'] ?? '') === 'MX' && ($account['livemode'] ?? false) !== true &&
            ($account['charges_enabled'] ?? false) === true && ($account['payouts_enabled'] ?? false) === true &&
            ($account['capabilities']['transfers'] ?? '') === 'active', 409, 'Cuenta Connect MX pendiente de validación');
        return $account;
    }
    public function authorize(array $actor, array $input): array
    {
        $client = safeId($input['clientId'] ?? null); $this->bound($actor, 'clientes', $client);
        [$route, $order] = $this->order(safeId($input['tripId'] ?? null));
        requireThat($order->data['clientId'] === $client, 403, 'El viaje pertenece a otro cliente');
        requireThat(in_array($route->data['status'] ?? '', ['Aceptada','Asignada'], true), 409, 'El viaje debe estar asignado');
        $this->approved($order); $this->noHold($order);
        $driverLink = $this->repository->get('stripeLegacyLinks', 'conductor_' . $order->data['driverId']);
        $this->bound(['uid' => safeId($driverLink->data['uid'] ?? null)], 'conductores', $order->data['driverId']);
        $connected = $this->repository->get('stripeConnectDrivers', $order->data['driverId']);
        requireThat(($connected->data['environment'] ?? '') === 'test', 409, 'Cuenta Connect no pertenece a TEST');
        $account = safeId($connected->data['accountId'] ?? null, 'acct_'); $this->readyAccount($account);
        $customer = $this->customer($actor, $client);
        if (!empty($order->data['paymentIntentId'])) {
            $payment = $this->stripe->request('GET', '/v1/payment_intents/' . safeId($order->data['paymentIntentId'], 'pi_'));
        } else {
            $anchor = $order->id . ':' . $order->data['quoteRevision']; $operation = $this->operations->id('authorize', $anchor); $this->lock($order, $operation);
            $payment = $this->operations->execute('authorize', $anchor, '/v1/payment_intents', [
                'amount' => $order->data['totalCents'],'currency' => 'mxn','customer' => $customer,'payment_method_types' => ['card'],'capture_method' => 'manual',
                'payment_method_options' => ['card' => ['request_three_d_secure' => 'automatic']],
                'transfer_group' => 'triplogix_' . $order->id,
                'metadata' => ['tripId' => $order->id,'clientId' => $client,'driverId' => $order->data['driverId'],'connectDestination' => $account,'policy' => Pricing::VERSION]
            ], '/v1/payment_intents');
            $this->payment($payment, $order);
            $this->finish($order->id, $operation, ['paymentIntentId' => $payment['id'],'authRequestedAt' => timestamp(),'state' => 'awaiting_card_confirmation']);
        }
        $this->payment($payment, $order);
        requireThat(($payment['amount'] ?? null) === $order->data['totalCents'] && ($payment['customer'] ?? '') === $customer && ($payment['metadata']['connectDestination'] ?? '') === $account, 409, 'Autorización de otro cliente o conductor');
        return ['id' => $payment['id'],'clientSecret' => $payment['client_secret'],'status' => $payment['status'],'quote' => $order->data['quote']];
    }
    public function approveFinal(array $actor, array $input): array
    {
        $this->admin($actor); [$route, $order] = $this->order(safeId($input['tripId'] ?? null)); $this->approved($order); $this->noHold($order);
        $final = cents($input['finalBaseFareCents'] ?? null, 1000);
        requireThat(($input['reviewedReceipt'] ?? false) === true && ($route->data['status'] ?? '') === 'Finalizado' &&
            !empty($order->data['paymentIntentId']) && empty($order->data['paidAt']) && empty($order->data['activeOperation']) && $final <= $order->data['totalCents'], 409, 'La tarifa final requiere revisión y autorización vigente');
        $payment = $this->stripe->request('GET', '/v1/payment_intents/' . safeId($order->data['paymentIntentId'], 'pi_')); $this->payment($payment, $order);
        requireThat(($payment['status'] ?? '') === 'requires_capture' && ($payment['amount_capturable'] ?? 0) >= $final, 409, 'No existe autorización suficiente');
        $at = timestamp(); $this->repository->commit([$order->write(['finalBaseFareCents' => $final,'finalApprovedAt' => $at,'finalRevision' => bin2hex(random_bytes(16)),
            'finalApprovedBy' => $actor['uid'],'state' => 'final_reviewed'])]);
        return ['tripId' => $order->id,'finalApprovedAt' => $at,'captureEstimate' => ['allowed' => true,'amountToCaptureCents' => $final]];
    }
    public function capture(array $actor, array $input): array
    {
        $this->admin($actor); [$route, $order] = $this->order(safeId($input['tripId'] ?? null)); $this->approved($order); $this->noHold($order);
        $final = cents($order->data['finalBaseFareCents'] ?? null, 1000);
        requireThat(($route->data['status'] ?? '') === 'Finalizado' && ($order->data['finalApprovedBy'] ?? '') === $actor['uid'] && !empty($order->data['finalApprovedAt']), 409, 'Falta revisión final de este administrador');
        $payment = $this->stripe->request('GET', '/v1/payment_intents/' . safeId($order->data['paymentIntentId'] ?? null, 'pi_')); $this->payment($payment, $order);
        if (($payment['status'] ?? '') === 'succeeded') {
            requireThat(($payment['amount_received'] ?? null) === $final, 409, 'La captura requiere conciliación');
            $operation = $this->operations->id('capture', $payment['id'] . ':' . $order->data['finalRevision']);
            if (($order->data['activeOperation'] ?? '') === $operation) { $this->finish($order->id, $operation, ['capturedCents' => $final,'captureRequestedAt' => timestamp()]); }
            return ['id' => $payment['id'],'status' => 'succeeded','alreadyCaptured' => true];
        }
        requireThat(($payment['status'] ?? '') === 'requires_capture' && $final <= ($payment['amount_capturable'] ?? 0), 409, 'El total supera la autorización o no está capturable');
        $anchor = $payment['id'] . ':' . $order->data['finalRevision']; $operation = $this->operations->id('capture', $anchor); $this->lock($order, $operation);
        $result = $this->operations->execute('capture', $anchor, '/v1/payment_intents/' . $payment['id'] . '/capture', ['amount_to_capture' => $final], '/v1/payment_intents');
        $this->payment($result, $order); requireThat(($result['amount_received'] ?? null) === $final, 409, 'Captura pendiente de conciliación');
        $this->finish($order->id, $operation, ['state' => 'capture_requested','capturedCents' => $final,'captureRequestedAt' => timestamp()]);
        return ['id' => $result['id'],'status' => $result['status'],'amountReceivedCents' => $final];
    }
    public function settle(array $actor, array $input): array
    {
        $this->admin($actor); [$route, $order] = $this->order(safeId($input['tripId'] ?? null)); $this->approved($order); $this->noHold($order);
        requireThat(($route->data['status'] ?? '') === 'Finalizado' && !empty($order->data['finalApprovedAt']), 409, 'Falta viaje finalizado y tarifa revisada');
        if (!empty($order->data['settlementTransferId'])) { return ['transferId' => $order->data['settlementTransferId'],'status' => 'allocated_to_driver','alreadyAllocated' => true,
            'driverCents' => $order->data['driverSettledCents'],'commissionCents' => $order->data['commissionSettledCents']]; }
        requireThat(($order->data['state'] ?? '') === 'captured_pending_settlement' && !empty($order->data['paidAt']), 409, 'Falta confirmación de captura mediante webhook firmado');
        $payment = $this->stripe->request('GET', '/v1/payment_intents/' . safeId($order->data['paymentIntentId'] ?? null, 'pi_'), ['expand' => ['latest_charge.balance_transaction']]);
        $this->payment($payment, $order);
        requireThat(($payment['status'] ?? '') === 'succeeded' && ($payment['amount_received'] ?? null) === ($order->data['finalBaseFareCents'] ?? null), 409, 'La captura no corresponde a la tarifa final');
        $charge = $payment['latest_charge'] ?? null; $balance = is_array($charge) ? ($charge['balance_transaction'] ?? null) : null;
        requireThat(is_array($charge) && ($charge['paid'] ?? false) === true && ($charge['captured'] ?? false) === true &&
            empty($charge['disputed']) && empty($charge['refunded']) && ($charge['amount_refunded'] ?? 0) === 0 && is_array($balance) &&
            ($balance['currency'] ?? '') === 'mxn' && ($balance['amount'] ?? null) === $payment['amount_received'] && is_int($balance['fee'] ?? null), 409, 'Esperar comisión real o revisar reembolso/disputa');
        $split = Pricing::split($payment['amount_received'], $balance['fee']);
        $connected = $this->repository->get('stripeConnectDrivers', $order->data['driverId']);
        requireThat(($connected->data['environment'] ?? '') === 'test' && ($connected->data['accountId'] ?? '') === ($payment['metadata']['connectDestination'] ?? null), 409, 'La cuenta Connect cambió');
        $account = safeId($connected->data['accountId'], 'acct_'); $this->readyAccount($account);
        $anchor = $order->id . ':' . safeId($charge['id'] ?? null, 'ch_'); $operation = $this->operations->id('settle', $anchor); $this->lock($order, $operation);
        $transfer = $this->operations->execute('settle', $anchor, '/v1/transfers', ['amount' => $split['driverCents'],'currency' => 'mxn','destination' => $account,
            'source_transaction' => $charge['id'],'transfer_group' => 'triplogix_' . $order->id,'metadata' => ['tripId' => $order->id,'driverId' => $order->data['driverId'],
                'policy' => Pricing::VERSION,'stripeFeeCents' => (string) $split['stripeFeeCents'],'mauricioCommissionCents' => (string) $split['commissionCents']]], '/v1/transfers');
        requireThat(($transfer['livemode'] ?? true) === false && ($transfer['amount'] ?? null) === $split['driverCents'] && ($transfer['destination'] ?? '') === $account, 409, 'Transferencia incompatible');
        $this->finish($order->id, $operation, ['state' => 'allocated_to_driver','settlementTransferId' => $transfer['id'],'settlementChargeId' => $charge['id'],
            'settlementFeeBalanceTransactionId' => safeId($balance['id'] ?? null, 'txn_'),'actualStripeFeeCents' => $split['stripeFeeCents'],
            'commissionSettledCents' => $split['commissionCents'],'driverSettledCents' => $split['driverCents'],'settledAt' => timestamp()]);
        return $split + ['transferId' => $transfer['id'],'status' => 'allocated_to_driver','livemode' => false];
    }
    public function cancel(array $actor, array $input): array
    {
        [$route, $order] = $this->order(safeId($input['tripId'] ?? null));
        if (($actor['admin'] ?? false) !== true) { $client = safeId($input['clientId'] ?? null); $this->bound($actor, 'clientes', $client); requireThat($order->data['clientId'] === $client, 403, 'El viaje pertenece a otro cliente'); }
        requireThat(($route->data['status'] ?? '') === 'Cancelado', 409, 'Primero debe constar la cancelación operativa');
        $payment = $this->stripe->request('GET', '/v1/payment_intents/' . safeId($order->data['paymentIntentId'] ?? null, 'pi_')); $this->payment($payment, $order);
        if (($payment['status'] ?? '') === 'canceled') {
            $operation = $this->operations->id('cancel', $payment['id']);
            if (($order->data['activeOperation'] ?? '') === $operation) { $this->finish($order->id, $operation, ['cancellationRequestedAt' => timestamp()]); }
            return ['id' => $payment['id'],'status' => 'canceled','alreadyCanceled' => true];
        }
        requireThat(in_array($payment['status'] ?? '', ['requires_capture','requires_confirmation','requires_action','requires_payment_method','processing'], true), 409, 'El pago capturado requiere reembolso');
        $operation = $this->operations->id('cancel', $payment['id']); $this->lock($order, $operation);
        $result = $this->operations->execute('cancel', $payment['id'], '/v1/payment_intents/' . $payment['id'] . '/cancel', ['cancellation_reason' => 'requested_by_customer'], '/v1/payment_intents');
        $this->finish($order->id, $operation, ['cancellationRequestedAt' => timestamp()]);
        return ['id' => $result['id'],'status' => $result['status'],'livemode' => false];
    }
    public function onboard(array $actor, array $input): array
    {
        $driver = safeId($input['driverId'] ?? null); $this->bound($actor, 'conductores', $driver);
        $urls = [];
        foreach (['driverReturnUrl','driverRefreshUrl'] as $key) {
            $url = $this->config->value($key, ''); $parts = parse_url($url); $origin = is_array($parts) ? (($parts['scheme'] ?? '') . '://' . ($parts['host'] ?? '') . (isset($parts['port']) ? ':' . $parts['port'] : '')) : '';
            requireThat(filter_var($url, FILTER_VALIDATE_URL) !== false && ($parts['scheme'] ?? '') === 'https' && empty($parts['user']) && empty($parts['fragment']) &&
                in_array($origin, $this->config->value('allowedOrigins', []), true), 503, 'Configura URLs HTTPS aprobadas para onboarding'); $urls[] = $url;
        }
        $record = $this->repository->get('stripeConnectDrivers', $driver, false);
        if ($record === null) {
            $account = $this->operations->execute('connect', $driver, '/v1/accounts', ['type' => 'express','country' => 'MX',
                'capabilities' => ['transfers' => ['requested' => true],'card_payments' => ['requested' => true]],'metadata' => ['triplogixDriverId' => $driver]], '/v1/accounts');
            $accountId = safeId($account['id'], 'acct_');
            $this->repository->commit([['collection' => 'stripeConnectDrivers','id' => $driver,'version' => null,
                'fields' => ['accountId' => $accountId,'driverId' => $driver,'environment' => 'test','createdAt' => timestamp()]]]);
        } else { requireThat(($record->data['environment'] ?? '') === 'test', 409, 'Cuenta Connect incompatible'); $accountId = safeId($record->data['accountId'] ?? null, 'acct_'); }
        $link = $this->stripe->request('POST', '/v1/account_links', ['account' => $accountId,'refresh_url' => $urls[1],'return_url' => $urls[0],'type' => 'account_onboarding'], 'triplogix-qa-link-' . bin2hex(random_bytes(16)));
        requireThat(is_string($link['url'] ?? null) && str_starts_with($link['url'], 'https://connect.stripe.com/'), 503, 'Enlace Stripe inválido');
        return ['url' => $link['url'],'expiresAt' => $link['expires_at'],'sandbox' => true];
    }
    public function driverStatus(array $actor, array $input): array
    {
        $driver = safeId($input['driverId'] ?? null); $this->bound($actor, 'conductores', $driver); $record = $this->repository->get('stripeConnectDrivers', $driver, false);
        if ($record === null) { return ['connected' => false,'chargesEnabled' => false,'payoutsEnabled' => false,'detailsSubmitted' => false,'livemode' => false]; }
        requireThat(($record->data['environment'] ?? '') === 'test', 409, 'Cuenta Connect incompatible');
        $account = $this->stripe->request('GET', '/v1/accounts/' . safeId($record->data['accountId'] ?? null, 'acct_'));
        return ['connected' => true,'chargesEnabled' => ($account['charges_enabled'] ?? false) === true,'payoutsEnabled' => ($account['payouts_enabled'] ?? false) === true,
            'detailsSubmitted' => ($account['details_submitted'] ?? false) === true,'requirementsDue' => count($account['requirements']['currently_due'] ?? []),'livemode' => false];
    }

    /**
     * Refund + independent transfer reversal (separate charges and transfers).
     * Recovery amount is an explicitly reviewed administrator plan. Fee losses
     * remain on reconciliation hold; no unapproved driver debt or bank debit.
     */
    public function refund(array $actor, array $input): array
    {
        $this->admin($actor); [, $order] = $this->order(safeId($input['tripId'] ?? null));
        requireThat(($input['reviewedPlan'] ?? false) === true && !empty($order->data['paidAt']), 409, 'Se requiere plan de reembolso revisado y captura confirmada');
        $amount = cents($input['amountCents'] ?? null, 1); $recover = cents($input['reverseTransferCents'] ?? null);
        $request = safeId($input['requestId'] ?? null); $anchor = $order->id . ':' . $request;
        $id = hash('sha256', 'refund:' . $anchor); $plan = $this->repository->get('stripeRefunds', $id, false);
        if ($plan !== null) {
            requireThat(($plan->data['amountCents'] ?? null) === $amount && ($plan->data['reverseTransferCents'] ?? null) === $recover, 409, 'El plan de reembolso es inmutable');
            if (($plan->data['state'] ?? '') === 'completed') { return $plan->data['result'] + ['alreadyRefunded' => true]; }
        }
        $payment = $this->stripe->request('GET', '/v1/payment_intents/' . safeId($order->data['paymentIntentId'] ?? null, 'pi_'), ['expand' => ['latest_charge']]);
        $this->payment($payment, $order); $charge = $payment['latest_charge'] ?? null;
        requireThat(($payment['status'] ?? '') === 'succeeded' && is_array($charge) && !empty($charge['captured']) && empty($charge['disputed']), 409, 'La captura no permite reembolso automático; revisa cualquier disputa');
        $chargeId = safeId($charge['id'] ?? null, 'ch_');
        if ($plan === null) { requireThat($amount <= ($payment['amount_received'] - ($charge['amount_refunded'] ?? 0)), 409, 'El reembolso supera el importe disponible'); }
        requireThat(!empty($order->data['settlementTransferId']) || $recover === 0, 409, 'No existe transferencia para revertir');
        if ($recover > 0) {
            $transferId = safeId($order->data['settlementTransferId'], 'tr_'); $transfer = $this->stripe->request('GET', '/v1/transfers/' . $transferId);
            requireThat(($transfer['source_transaction'] ?? '') === $chargeId && ($transfer['currency'] ?? '') === 'mxn' &&
                ($transfer['amount'] ?? null) === ($order->data['driverSettledCents'] ?? null), 409, 'La transferencia no corresponde a este cargo');
            $reversalOperation = $this->repository->get('stripeFinancialOperations', $this->operations->id('refund-reversal', $anchor), false);
            requireThat(($reversalOperation?->data['state'] ?? '') === 'completed' || $recover <= ($transfer['amount'] - ($transfer['amount_reversed'] ?? 0)), 409, 'La reversión supera la transferencia pendiente');
        }
        $this->lock($order, $id); $current = $this->repository->get('stripeOrders', $order->id);
        $writes = [$current->write(['financialHold' => 'refund_processing','refundPending' => true])];
        if ($plan === null) { $writes[] = ['collection' => 'stripeRefunds','id' => $id,'version' => null,'fields' => [
            'tripId' => $order->id,'amountCents' => $amount,'reverseTransferCents' => $recover,'chargeId' => $chargeId,'reviewedBy' => $actor['uid'],'createdAt' => timestamp(),'state' => 'started']]; }
        $this->repository->commit($writes);
        $refund = $this->operations->execute('refund', $anchor, '/v1/refunds', ['charge' => $chargeId,'amount' => $amount,
            'reason' => 'requested_by_customer','metadata' => ['tripId' => $order->id,'refundRequestId' => $request]], '/v1/refunds');
        requireThat(($refund['charge'] ?? '') === $chargeId && ($refund['amount'] ?? null) === $amount && ($refund['currency'] ?? '') === 'mxn', 409, 'Reembolso incompatible');
        $plan = $this->repository->get('stripeRefunds', $id);
        $this->repository->commit([$plan->write(['refundId' => safeId($refund['id'] ?? null, 're_'),'providerStatus' => $refund['status'] ?? 'pending'])]);
        $result = ['refundId' => $refund['id'],'refundStatus' => $refund['status'] ?? 'pending','amountCents' => $amount,'reconciliationRequired' => true,'livemode' => false];
        if (($refund['status'] ?? '') !== 'succeeded') { return $result + ['recoveryStatus' => 'waiting_for_refund']; }
        $reversalId = null;
        if ($recover > 0) {
            try {
                $reversal = $this->operations->execute('refund-reversal', $anchor, '/v1/transfers/' . $transferId . '/reversals',
                    ['amount' => $recover,'metadata' => ['tripId' => $order->id,'refundId' => $refund['id']]], '/v1/transfers/' . $transferId . '/reversals');
                requireThat(($reversal['amount'] ?? null) === $recover && ($reversal['transfer'] ?? '') === $transferId, 409, 'Reversión incompatible');
                $reversalId = safeId($reversal['id'] ?? null, 'trr_');
            } catch (ApiError) {
                // Customer refund already happened: never report it as a failed refund.
                return $result + ['recoveryStatus' => 'pending','recoveryAmountCents' => $recover];
            }
        }
        $latestCharge = $this->stripe->request('GET', '/v1/charges/' . $chargeId);
        $current = $this->repository->get('stripeOrders', $order->id); $plan = $this->repository->get('stripeRefunds', $id);
        requireThat(($current->data['activeOperation'] ?? '') === $id, 409, 'El reembolso requiere conciliación');
        $result += ['recoveryStatus' => $recover > 0 ? 'reversed' : 'not_requested','reversalId' => $reversalId,'recoveryAmountCents' => $recover];
        $this->repository->commit([
            $plan->write(['state' => 'completed','result' => $result,'completedAt' => timestamp()]),
            $current->write(['activeOperation' => null,'refundPending' => false,'financialHold' => 'refund_reconciliation_required',
                'state' => ($latestCharge['refunded'] ?? false) ? 'refunded' : 'partially_refunded','refundedCents' => cents($latestCharge['amount_refunded'] ?? null)])
        ]);
        return $result;
    }

    public function reverseTransfer(array $actor, array $input): array
    {
        $this->admin($actor); [, $order] = $this->order(safeId($input['tripId'] ?? null));
        requireThat(($input['reviewedPlan'] ?? false) === true && !empty($order->data['financialHold']) && !empty($order->data['settlementTransferId']), 409, 'Se requiere una retención y plan de reversión revisado');
        $amount = cents($input['amountCents'] ?? null, 1); $request = safeId($input['requestId'] ?? null); $anchor = $order->id . ':' . $request;
        $transferId = safeId($order->data['settlementTransferId'], 'tr_'); $transfer = $this->stripe->request('GET', '/v1/transfers/' . $transferId);
        requireThat(($transfer['source_transaction'] ?? '') === ($order->data['settlementChargeId'] ?? null) && ($transfer['currency'] ?? '') === 'mxn', 409, 'Transferencia incompatible');
        $existing = $this->repository->get('stripeFinancialOperations', $this->operations->id('manual-reversal', $anchor), false);
        requireThat(($existing?->data['state'] ?? '') === 'completed' || $amount <= ($transfer['amount'] - ($transfer['amount_reversed'] ?? 0)), 409, 'Reversión mayor al saldo de la transferencia');
        $operation = $this->operations->id('manual-reversal', $anchor); $this->lock($order, $operation);
        $result = $this->operations->execute('manual-reversal', $anchor, '/v1/transfers/' . $transferId . '/reversals',
            ['amount' => $amount,'metadata' => ['tripId' => $order->id,'reviewedBy' => $actor['uid']]], '/v1/transfers/' . $transferId . '/reversals');
        requireThat(($result['transfer'] ?? '') === $transferId && ($result['amount'] ?? null) === $amount, 409, 'Reversión incompatible');
        $this->finish($order->id, $operation, ['lastReversalId' => $result['id'],'reversalReviewRequired' => true]);
        return ['reversalId' => $result['id'],'amountCents' => $amount,'reconciliationRequired' => true,'livemode' => false];
    }
}
